
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  MapPin,
  PhoneCall,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import type { NetworkWorkflowStage } from '../components/AgentNetwork3D';

const LazyAgentNetwork3D = lazy(() =>
  import('../components/AgentNetwork3D').then((m) => ({ default: m.AgentNetwork3D })),
);
import { BuyerLocationBar } from '../components/BuyerLocationBar';
import { NagpurMap, type MapSupplierPin } from '../components/NagpurMap';
import { Modal } from '../components/Modal';
import {
  searchCatalogue,
  requestQuotations,
  listTenantRecords,
  prepareBuyerCallBatch,
  type CatalogueResult,
  type PreparedCallSupplier,
  type RealTestCallReadiness,
  type TenantRecord,
} from '../firebase/functions';
import { selectListingIdsForCalling, maskPhoneDisplay } from '../utils/buyerCalling';
import { useAuth } from '../context/AuthContext';
import { useBuyerLocation } from '../context/BuyerLocationContext';
import { createRfqAndQueueCall } from '../services/partbridgeBackend';
import {
  DISTANCE_FILTERS,
  buildOpenStreetMapDirectionsUrl,
  filterAndSortSuppliersByDistance,
  formatDistanceKm,
  formatSupplierAddress,
  isValidCoordinatePair,
} from '../utils/distance';
import { auth } from '../firebase/firebase';
import { formatAgentApiError, getAgentApiBaseUrl, hasAgentApiEndpoint } from '../utils/agentApi';
import { GlassCard } from '../components/GlassCard';
import {
  createBuyerEnquiryUploadSession,
  uploadBuyerEnquiryPhoto,
  finalizeBuyerEnquiry,
  type BuyerEnquiryUploadSession,
} from '../firebase/functions';

const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
];
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
const AGENT_API_URL = getAgentApiBaseUrl();
const HAS_API_ENDPOINT = hasAgentApiEndpoint();

interface FormErrors {
  modelNumber?: string;
  partNumber?: string;
  brand?: string;
  quantity?: string;
  modelPhoto?: string;
  description?: string;
}

interface ImageExtractionData {
  visible_markings: string[];
  possible_part_number: string | null;
  possible_brand: string | null;
  part_category: string | null;
  physical_characteristics: string;
  possible_machine_models: string[];
  search_keywords: string[];
  confidence: 'low' | 'medium' | 'high';
  is_uncertain: boolean;
  needs_buyer_confirmation: string[];
  advisory_note: string;
}

interface ConfirmedDiscoveryContext {
  modelNumber: string;
  partNumber: string;
  brand: string;
  quantity: number;
  description: string;
}

interface SubmittedRequirement {
  enquiryId: string;
  modelNumber: string;
  partNumber: string;
  brand: string;
  quantity: number;
  description: string;
  status: string;
  previewUrl: string | null;
  photoName: string | null;
}

interface SubmissionAttempt {
  fingerprint: string;
  createKey: string;
  finalizeKey: string;
  session?: BuyerEnquiryUploadSession;
}

interface RfqAttempt {
  fingerprint: string;
  idempotencyKey: string;
}

type BuyerQuoteRecord = TenantRecord & {
  quoteId?: string;
  listingId?: string;
  productName?: string;
  partNumber?: string;
  brand?: string;
  supplierCompanyName?: string;
  requestedQuantity?: number;
  quotedUnitPrice?: number;
  currency?: string;
  deliveryLocation?: string;
  requiredByDate?: string | null;
  requirementSummary?: string;
  createdAt?: number;
};

const getCanonicalContentType = (file: File): string | null => {
  const mime = file.type.toLowerCase();

  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') {
    return mime;
  }

  if (mime === 'image/jpg') {
    return 'image/jpeg';
  }

  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];

  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return null;
  }
};

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong while submitting your requirement. Please try again.';
};

export const BuyerAgentPage: React.FC = () => {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const initialQuery = params.get('q') || '';
  const initialPart = params.get('part') || '';
  const initialBrand = params.get('brand') || '';
  const initialDesc = params.get('desc') || '';

  const fileInputRef = useRef<HTMLInputElement>(null);
  const attemptRef = useRef<SubmissionAttempt | null>(null);
  const rfqAttemptRef = useRef<RfqAttempt | null>(null);

  const [modelNumber, setModelNumber] = useState(initialQuery);
  const [partNumber, setPartNumber] = useState(initialPart);
  const [brand, setBrand] = useState(initialBrand);
  const [quantity, setQuantity] = useState(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [description, setDescription] = useState(initialDesc);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitted, setSubmitted] = useState<SubmittedRequirement | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');
  const { profile } = useAuth();
  const { buyerLocation, confirmedAddress } = useBuyerLocation();
  const mapSectionRef = useRef<HTMLDivElement>(null);
  const [catalogueResults, setCatalogueResults] = useState<CatalogueResult[]>([]);
  const [distanceFilterKm, setDistanceFilterKm] = useState<number | null>(null);
  const [focusedSupplierId, setFocusedSupplierId] = useState<string | null>(null);
  const [showResultsMap, setShowResultsMap] = useState(true);
  const [selectedListings, setSelectedListings] = useState<string[]>([]);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueSearchError, setCatalogueSearchError] = useState(false);
  const [lastRfqConfirmedCount, setLastRfqConfirmedCount] = useState(0);
  const [showNetworkViz, setShowNetworkViz] = useState(false);
  const [rfqLoading, setRfqLoading] = useState(false);
  const [catalogueMessage, setCatalogueMessage] = useState('');
  const [imageAnalysis, setImageAnalysis] = useState('');
  const [imageAnalysisError, setImageAnalysisError] = useState('');
  const [imageAnalysisLoading, setImageAnalysisLoading] = useState(false);
  const [extractedData, setExtractedData] = useState<ImageExtractionData | null>(null);
  const [confirmedContext, setConfirmedContext] = useState<ConfirmedDiscoveryContext | null>(null);
  const [reviewModel, setReviewModel] = useState('');
  const [reviewPartNumber, setReviewPartNumber] = useState('');
  const [reviewBrand, setReviewBrand] = useState('');
  const [reviewKeywords, setReviewKeywords] = useState('');
  const [suggestionsApplied, setSuggestionsApplied] = useState(false);
  const [rfqModalOpen, setRfqModalOpen] = useState(false);
  const [callPrepSuppliers, setCallPrepSuppliers] = useState<PreparedCallSupplier[]>([]);
  const [callPrepLoading, setCallPrepLoading] = useState(false);
  const [callPrepMode, setCallPrepMode] = useState('mock_demo');
  const [callPrepIsDemo, setCallPrepIsDemo] = useState(true);
  const [callPrepRealReadiness, setCallPrepRealReadiness] = useState<RealTestCallReadiness | null>(null);
  const [callPrepError, setCallPrepError] = useState('');
  const [rfqQuantity, setRfqQuantity] = useState(1);
  const [rfqDeliveryLocation, setRfqDeliveryLocation] = useState('');
  const [rfqRequiredByDate, setRfqRequiredByDate] = useState('');
  const [rfqNotes, setRfqNotes] = useState('');
  const [rfqConfirmed, setRfqConfirmed] = useState(false);
  const [rfqError, setRfqError] = useState('');
  const [recentQuotations, setRecentQuotations] = useState<BuyerQuoteRecord[]>([]);
  const [quotationsLoading, setQuotationsLoading] = useState(true);
  const [quotationsError, setQuotationsError] = useState('');

  const refreshQuotations = async () => {
    setQuotationsLoading(true);
    setQuotationsError('');
    try {
      const result = await listTenantRecords({ kind: 'quotations', limit: 20 });
      setRecentQuotations(result.records as BuyerQuoteRecord[]);
    } catch (err) {
      setQuotationsError(err instanceof Error ? err.message : 'Unable to load submitted quotation requests.');
    } finally {
      setQuotationsLoading(false);
    }
  };

  useEffect(() => {
    void refreshQuotations();
  }, []);

  useEffect(() => {
    if (location.hash === '#ai-calls') {
      navigate('/buyer/calls', { replace: true });
    }
  }, [location.hash, navigate]);

  useEffect(() => {
    if (initialQuery) setModelNumber(initialQuery);
    if (initialPart) setPartNumber(initialPart);
    if (initialBrand) setBrand(initialBrand);
    if (initialDesc) setDescription(initialDesc);
  }, [initialQuery, initialPart, initialBrand, initialDesc]);

  useEffect(() => {
    const state = location.state as {
      prefillPhoto?: File;
      prefillSpec?: {
        modelNumber?: string;
        partNumber?: string;
        brand?: string;
        description?: string;
      };
    } | null;

    if (state?.prefillSpec) {
      if (state.prefillSpec.modelNumber) setModelNumber(state.prefillSpec.modelNumber);
      if (state.prefillSpec.partNumber) setPartNumber(state.prefillSpec.partNumber);
      if (state.prefillSpec.brand) setBrand(state.prefillSpec.brand);
      if (state.prefillSpec.description) setDescription(state.prefillSpec.description);
    } else if (!initialQuery && !initialPart && !initialDesc) {
      try {
        const rawDraft = window.sessionStorage.getItem('partbridge.buyerAiPrefill.v1');
        if (rawDraft) {
          const parsed = JSON.parse(rawDraft) as {
            modelNumber?: string;
            partNumber?: string;
            brand?: string;
            description?: string;
          };
          if (parsed.modelNumber) setModelNumber(parsed.modelNumber);
          if (parsed.partNumber) setPartNumber(parsed.partNumber);
          if (parsed.brand) setBrand(parsed.brand);
          if (parsed.description) setDescription(parsed.description);
          window.sessionStorage.removeItem('partbridge.buyerAiPrefill.v1');
        }
      } catch {
        // Ignore storage read errors.
      }
    }

    const prefill = state?.prefillPhoto;
    if (!(prefill instanceof File)) return;
    const fileError = validateImageFile(prefill);
    if (fileError) {
      setErrors((prev) => ({ ...prev, modelPhoto: fileError }));
      return;
    }
    const nextUrl = URL.createObjectURL(prefill);
    setSelectedFile(prefill);
    setPreviewUrl(nextUrl);
  }, [location.state, initialQuery, initialPart, initialDesc]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (submitted?.previewUrl) {
        URL.revokeObjectURL(submitted.previewUrl);
      }
    };
  }, [submitted]);

  const validateImageFile = (file: File): string | null => {
    const lowerName = file.name.toLowerCase();
    const hasValidExt = ALLOWED_EXTENSIONS.some((ext) =>
      lowerName.endsWith(ext),
    );
    const hasValidMime = ALLOWED_IMAGE_TYPES.includes(file.type.toLowerCase());

    if (!hasValidMime && !hasValidExt) {
      return 'Please upload a valid JPG, JPEG, PNG, or WEBP image.';
    }

    if (!getCanonicalContentType(file)) {
      return 'The image format could not be identified.';
    }

    if (file.size <= 0) {
      return 'The selected image is empty.';
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      return 'Image size must be 10 MB or smaller.';
    }

    return null;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const fileError = validateImageFile(file);

    if (fileError) {
      setErrors((prev) => ({ ...prev, modelPhoto: fileError }));
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setErrors((prev) => ({ ...prev, modelPhoto: undefined }));
    setSubmissionError('');
    attemptRef.current = null;
  };

  const handleRemovePhoto = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(null);
    setPreviewUrl(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    attemptRef.current = null;
  };

  const handleReplacePhoto = () => {
    fileInputRef.current?.click();
  };

  const validateForm = (): FormErrors => {
    const nextErrors: FormErrors = {};

    if (!modelNumber.trim()) {
      nextErrors.modelNumber = 'Model number is required.';
    } else if (modelNumber.trim().length > 100) {
      nextErrors.modelNumber = 'Model number must be 100 characters or fewer.';
    }

    if (partNumber.trim().length > 80) {
      nextErrors.partNumber = 'Part number must be 80 characters or fewer.';
    }

    if (brand.trim().length > 80) {
      nextErrors.brand = 'Brand must be 80 characters or fewer.';
    }

    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) {
      nextErrors.quantity = 'Quantity must be a whole number between 1 and 1,000,000.';
    }

    if (selectedFile) {
      const fileError = validateImageFile(selectedFile);
      if (fileError) nextErrors.modelPhoto = fileError;
    }

    if (!description.trim()) {
      nextErrors.description = 'Spare part description is required.';
    } else if (description.trim().length > 3000) {
      nextErrors.description = 'Description must be 3000 characters or fewer.';
    }

    return nextErrors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isSubmitting) return;

    const validationErrors = validateForm();
    setErrors(validationErrors);
    setSubmissionError('');

    if (Object.keys(validationErrors).length > 0) return;

    const file = selectedFile;
    const trimmedModelNumber = modelNumber.trim();
    const trimmedDescription = description.trim();
    const contentType = file ? getCanonicalContentType(file) : null;

    if (file && !contentType) {
      setErrors({modelPhoto: 'Unsupported image format.'});
      return;
    }

    const fingerprint = [
      trimmedModelNumber,
      partNumber.trim(),
      brand.trim(),
      String(quantity),
      trimmedDescription,
      file?.name || 'NO_PHOTO',
      file?.size ?? 0,
      file?.lastModified ?? 0,
      file?.type ?? '',
    ].join('|');

    if (
      !attemptRef.current ||
      attemptRef.current.fingerprint !== fingerprint
    ) {
      attemptRef.current = {
        fingerprint,
        createKey: crypto.randomUUID(),
        finalizeKey: crypto.randomUUID(),
      };
    }

    const attempt = attemptRef.current;
    setIsSubmitting(true);

    try {
      if (!attempt.session) {
        attempt.session = await createBuyerEnquiryUploadSession({
          idempotencyKey: attempt.createKey,
          modelNumber: trimmedModelNumber,
          partNumber: partNumber.trim() || undefined,
          brand: brand.trim() || undefined,
          quantity,
          description: trimmedDescription,
          ...(confirmedAddress?.formattedAddress
            ? { deliveryAddress: confirmedAddress.formattedAddress.slice(0, 250) }
            : {}),
          ...(contentType ? {contentType} : {}),
        });
      }

      const session = attempt.session;

      if (!session.success || !session.enquiryId) {
        throw new Error('Unable to save your enquiry. Please try again.');
      }

      let finalResponse;

      if (session.status === 'submitted') {
        finalResponse = {
          success: true,
          enquiryId: session.enquiryId,
          status: 'submitted',
          message: 'Your enquiry was submitted successfully.',
        };
      } else {
        if (!file) {
          throw new Error(
            'Photo upload could not start. Please select the image again and retry.',
          );
        }

        try {
          await uploadBuyerEnquiryPhoto(session, file);
        } catch (uploadError) {
          try {
            finalResponse = await finalizeBuyerEnquiry({
              idempotencyKey: attempt.finalizeKey,
              enquiryId: session.enquiryId,
            });
          } catch {
            throw uploadError;
          }
        }

        if (!finalResponse) {
          finalResponse = await finalizeBuyerEnquiry({
            idempotencyKey: attempt.finalizeKey,
            enquiryId: session.enquiryId,
          });
        }
      }

      if (!finalResponse.success || !finalResponse.enquiryId) {
        throw new Error(
          finalResponse.message || 'The enquiry could not be submitted.',
        );
      }

      // Mirror submitted requirement to shared Firestore /rfqs so suppliers see it in real time.
      const activeBuyer = auth.currentUser;
      if (activeBuyer) {
        try {
          await createRfqAndQueueCall({
            buyerUid: activeBuyer.uid,
            buyerEmail: activeBuyer.email,
            buyerName: profile?.name || profile?.companyName || activeBuyer.email || 'Buyer',
            buyerLocation: {
              address: confirmedAddress?.formattedAddress || profile?.location || '',
              city: confirmedAddress?.district || profile?.city || '',
              lat: buyerLocation?.latitude ?? null,
              lng: buyerLocation?.longitude ?? null,
            },
            supplierId: null,
            queryText: trimmedDescription,
            partName: partNumber.trim() || trimmedModelNumber || brand.trim() || trimmedDescription.slice(0, 80),
            partNumber: partNumber.trim(),
            brand: brand.trim(),
            model: trimmedModelNumber,
            quantity,
            hubAddress: confirmedAddress?.formattedAddress || profile?.location || '',
            language: profile?.preferredLanguage || 'en-IN',
          });
        } catch (rfqErr) {
          const msg = rfqErr instanceof Error ? rfqErr.message : 'Unable to sync RFQ to shared Firestore.';
          console.error('BuyerAgentPage createRfqAndQueueCall failed:', rfqErr);
          setSubmissionError(`Enquiry submitted, but live supplier RFQ sync failed: ${msg}`);
        }
      }

      const confirmationPreviewUrl = file
        ? URL.createObjectURL(file)
        : null;

      setImageAnalysis('');
      setImageAnalysisError('');
      setExtractedData(null);
      setSuggestionsApplied(false);
      const nextConfirmed: ConfirmedDiscoveryContext = {
        modelNumber: trimmedModelNumber,
        partNumber: partNumber.trim(),
        brand: brand.trim(),
        quantity,
        description: trimmedDescription,
      };
      setConfirmedContext(nextConfirmed);
      setSubmitted({
        enquiryId: finalResponse.enquiryId,
        modelNumber: trimmedModelNumber,
        partNumber: partNumber.trim(),
        brand: brand.trim(),
        quantity,
        description: trimmedDescription,
        status: finalResponse.status || 'submitted',
        previewUrl: confirmationPreviewUrl,
        photoName: file?.name || null,
      });

      setSelectedFile(null);
      setPreviewUrl(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      setErrors({});
      setSubmissionError('');
      attemptRef.current = null;
      void runCatalogueDiscovery(nextConfirmed);
    } catch (error) {
      setSubmissionError(getErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitAnother = () => {
    if (submitted?.previewUrl) {
      URL.revokeObjectURL(submitted.previewUrl);
    }

    setSubmitted(null);
    setConfirmedContext(null);
    setExtractedData(null);
    setImageAnalysis('');
    setImageAnalysisError('');
    setSuggestionsApplied(false);
    setModelNumber('');
    setPartNumber('');
    setBrand('');
    setQuantity(1);
    setDescription('');
    setSubmissionError('');
    attemptRef.current = null;
  };

  const activeContext: ConfirmedDiscoveryContext = confirmedContext ?? {
    modelNumber: modelNumber.trim(),
    partNumber: partNumber.trim(),
    brand: brand.trim(),
    quantity,
    description: description.trim(),
  };

  const handleAnalyzeImage = async () => {
    if (!submitted?.photoName || imageAnalysisLoading) return;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setImageAnalysisError('Please sign in again before analyzing the image.');
      return;
    }
    if (!HAS_API_ENDPOINT) {
      setImageAnalysisError('Image inspection is currently unavailable.');
      return;
    }
    setImageAnalysisLoading(true);
    setImageAnalysisError('');
    setImageAnalysis('');
    setExtractedData(null);
    setSuggestionsApplied(false);
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch(`${AGENT_API_URL}/v1/analyze-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          enquiry_id: submitted.enquiryId,
          context: `Machine model: ${submitted.modelNumber}. Part number: ${submitted.partNumber || 'not provided'}. Brand: ${submitted.brand || 'not provided'}. Description: ${submitted.description}`.slice(0, 2000),
        }),
      });
      const rawText = await response.text();
      let data: Record<string, unknown> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          throw new Error('Image analysis returned an unreadable response.');
        }
      }
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? formatAgentApiError(data.detail) : 'Image inspection could not be completed.');
      if (data.success !== true || typeof data.analysis !== 'string') throw new Error('Unable to inspect this image right now. Please try again.');
      setImageAnalysis(data.analysis);
      const ext = data.extracted as Partial<ImageExtractionData> | undefined;
      if (ext && typeof ext === 'object') {
        const normalized: ImageExtractionData = {
          visible_markings: Array.isArray(ext.visible_markings) ? ext.visible_markings.filter((v): v is string => typeof v === 'string') : [],
          possible_part_number: typeof ext.possible_part_number === 'string' ? ext.possible_part_number : null,
          possible_brand: typeof ext.possible_brand === 'string' ? ext.possible_brand : null,
          part_category: typeof ext.part_category === 'string' ? ext.part_category : null,
          physical_characteristics: typeof ext.physical_characteristics === 'string' ? ext.physical_characteristics : '',
          possible_machine_models: Array.isArray(ext.possible_machine_models) ? ext.possible_machine_models.filter((v): v is string => typeof v === 'string') : [],
          search_keywords: Array.isArray(ext.search_keywords) ? ext.search_keywords.filter((v): v is string => typeof v === 'string') : [],
          confidence: ext.confidence === 'high' || ext.confidence === 'medium' ? ext.confidence : 'low',
          is_uncertain: Boolean(ext.is_uncertain),
          needs_buyer_confirmation: Array.isArray(ext.needs_buyer_confirmation) ? ext.needs_buyer_confirmation.filter((v): v is string => typeof v === 'string') : [],
          advisory_note: typeof ext.advisory_note === 'string' ? ext.advisory_note : 'Advisory image analysis only. Please verify before requesting quotes.',
        };
        setExtractedData(normalized);
        // Pre-fill review inputs without overriding confirmed buyer-provided fields.
        setReviewModel(submitted.modelNumber || normalized.possible_machine_models[0] || '');
        setReviewPartNumber(submitted.partNumber || normalized.possible_part_number || '');
        setReviewBrand(submitted.brand || normalized.possible_brand || '');
        setReviewKeywords(normalized.search_keywords.join(' '));
      }
    } catch (error) {
      setImageAnalysisError(formatAgentApiError(error, 'Unable to analyze this image.'));
    } finally {
      setImageAnalysisLoading(false);
    }
  };

  const handleConfirmSuggestions = () => {
    const nextModel = reviewModel.trim() || activeContext.modelNumber;
    const nextPart = reviewPartNumber.trim() || activeContext.partNumber;
    const nextBrand = reviewBrand.trim() || activeContext.brand;
    const extraKw = reviewKeywords.trim();
    const nextDescription = extraKw && !activeContext.description.toLowerCase().includes(extraKw.toLowerCase())
      ? `${activeContext.description} ${extraKw}`.trim().slice(0, 3000)
      : activeContext.description;
    setConfirmedContext({
      modelNumber: nextModel,
      partNumber: nextPart,
      brand: nextBrand,
      quantity: activeContext.quantity,
      description: nextDescription,
    });
    setModelNumber(nextModel);
    setPartNumber(nextPart);
    setBrand(nextBrand);
    setDescription(nextDescription);
    setSuggestionsApplied(true);
    void runCatalogueDiscovery({
      modelNumber: nextModel,
      partNumber: nextPart,
      brand: nextBrand,
      quantity: activeContext.quantity,
      description: nextDescription,
    });
  };

  const runCatalogueDiscovery = async (ctx: ConfirmedDiscoveryContext) => {
    if (!ctx.modelNumber && !ctx.partNumber && !ctx.brand && !ctx.description) {
      setCatalogueMessage('Enter a machine model number, part number, brand, or description first.');
      return;
    }
    setCatalogueLoading(true);
    setCatalogueSearchError(false);
    setLastRfqConfirmedCount(0);
    setCatalogueMessage('');
    setSelectedListings([]);
    try {
      const result = await searchCatalogue({
        partNumber: ctx.partNumber || undefined,
        machineModel: ctx.modelNumber || undefined,
        brand: ctx.brand || undefined,
        keywords: ctx.description.slice(0, 200) || undefined,
        limit: 20,
      });
      setCatalogueResults(result.results);
      setCatalogueMessage(result.results.length ? `Found ${result.results.length} public catalogue match(es). These are catalogue suggestions only; prices and exact stock require a supplier quotation.` : 'No public catalogue matches were found. Try adjusting the part number, brand, or keywords.');
    } catch (error) {
      setCatalogueSearchError(true);
      setCatalogueMessage(error instanceof Error ? error.message : 'Catalogue search failed.');
    } finally {
      setCatalogueLoading(false);
    }
  };

  const handleCatalogueSearch = async () => {
    await runCatalogueDiscovery(activeContext);
  };

  const displayedCatalogueResults = useMemo(
    () =>
      filterAndSortSuppliersByDistance(
        catalogueResults,
        buyerLocation,
        distanceFilterKm,
      ),
    [catalogueResults, buyerLocation, distanceFilterKm],
  );

  const visibleTopCallIdsKey = useMemo(
    () => displayedCatalogueResults.slice(0, 5).map((item) => item.listingId).join(','),
    [displayedCatalogueResults],
  );

  useEffect(() => {
    if (!visibleTopCallIdsKey) {
      setCallPrepSuppliers([]);
      setCallPrepError('');
      setCallPrepLoading(false);
      return;
    }
    const listingIds = visibleTopCallIdsKey.split(',').filter(Boolean);
    let cancelled = false;
    setCallPrepLoading(true);
    setCallPrepError('');
    void prepareBuyerCallBatch({ listingIds })
      .then((res) => {
        if (cancelled) return;
        setCallPrepSuppliers(res.suppliers);
        setCallPrepMode(res.mode);
        setCallPrepIsDemo(res.isDemoMode);
        setCallPrepRealReadiness(res.realTestCall ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setCallPrepSuppliers([]);
        setCallPrepError(err instanceof Error ? err.message : 'Unable to check AI call readiness right now.');
      })
      .finally(() => {
        if (!cancelled) setCallPrepLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visibleTopCallIdsKey]);

  const handleOpenAuthorizeCalling = () => {
    const visibleIds = displayedCatalogueResults.map((item) => item.listingId);
    const chosen = selectListingIdsForCalling(visibleIds, callPrepSuppliers, selectedListings, 5);
    if (chosen.length > 0) {
      setSelectedListings(chosen);
    }
    const qs = new URLSearchParams();
    if (submitted?.enquiryId) qs.set('enquiryId', submitted.enquiryId);
    if (activeContext.modelNumber) qs.set('model', activeContext.modelNumber);
    if (activeContext.partNumber) qs.set('part', activeContext.partNumber);
    if (activeContext.brand) qs.set('brand', activeContext.brand);
    if (activeContext.quantity) qs.set('qty', String(activeContext.quantity));
    if (activeContext.description) {
      qs.set('desc', activeContext.description.slice(0, 300));
      qs.set('specs', activeContext.description.slice(0, 300));
    }
    if (chosen.length > 0) qs.set('listingIds', chosen.join(','));
    navigate(`/buyer/calls${qs.toString() ? `?${qs.toString()}` : ''}`);
  };

  const mapPins = useMemo<MapSupplierPin[]>(
    () =>
      displayedCatalogueResults
        .filter((item) => isValidCoordinatePair(item.latitude, item.longitude))
        .map((item) => ({
          listingId: item.listingId,
          companyName: item.companyName,
          address: formatSupplierAddress(item),
          partLabel: `${item.productName} (${item.partNumber})`,
          availabilityLabel: item.availability.replaceAll('_', ' '),
          latitude: item.latitude as number,
          longitude: item.longitude as number,
          distanceKm: item.distanceKm,
        })),
    [displayedCatalogueResults],
  );

  const handleAskBuyerAgentSearch = () => {
    if (!activeContext.modelNumber && !activeContext.partNumber && !activeContext.brand && !activeContext.description) {
      setCatalogueMessage('Enter spare-part details before searching for suppliers.');
      return;
    }
    setConfirmedContext(activeContext);
    void runCatalogueDiscovery(activeContext);
  };

  const openRfqReviewModal = () => {
    if (selectedListings.length === 0) {
      setCatalogueMessage('Select at least one supplier listing before requesting quotations.');
      return;
    }
    const defaultSummary = [
      activeContext.modelNumber ? `Machine model: ${activeContext.modelNumber}` : '',
      activeContext.partNumber ? `Part number: ${activeContext.partNumber}` : '',
      activeContext.brand ? `Brand: ${activeContext.brand}` : '',
      activeContext.description,
    ]
      .filter(Boolean)
      .join(' — ')
      .slice(0, 2000);
    setRfqQuantity(Number.isSafeInteger(activeContext.quantity) && activeContext.quantity >= 1 ? activeContext.quantity : 1);
    setRfqDeliveryLocation(
      (confirmedAddress?.formattedAddress || profile?.deliveryAddress?.formattedAddress || profile?.location || '').trim(),
    );
    setRfqRequiredByDate('');
    setRfqNotes(defaultSummary || 'Requesting formal quotation and lead time confirmation.');
    setRfqConfirmed(false);
    setRfqError('');
    rfqAttemptRef.current = null;
    setRfqModalOpen(true);
  };

  const handleRequestQuotes = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rfqLoading) return;
    if (selectedListings.length === 0) {
      setRfqError('Select at least one supplier and part listing.');
      return;
    }
    if (!Number.isSafeInteger(rfqQuantity) || rfqQuantity < 1 || rfqQuantity > 1000000) {
      setRfqError('Required quantity must be a whole number between 1 and 1,000,000.');
      return;
    }
    const cleanLocation = rfqDeliveryLocation.trim();
    if (!cleanLocation) {
      setRfqError('Delivery location is required.');
      return;
    }
    const cleanSummary = rfqNotes.trim();
    if (!cleanSummary) {
      setRfqError('Please provide part requirements or notes for the selected suppliers.');
      return;
    }
    if (!rfqConfirmed) {
      setRfqError('Explicit buyer confirmation is required before sending quotation requests.');
      return;
    }

    const sortedListingIds = [...selectedListings].sort();
    const cleanDate = rfqRequiredByDate.trim() || undefined;
    const fingerprint = [
      sortedListingIds.join(','),
      String(rfqQuantity),
      cleanLocation,
      cleanDate || '',
      cleanSummary,
    ].join('|');

    if (!rfqAttemptRef.current || rfqAttemptRef.current.fingerprint !== fingerprint) {
      rfqAttemptRef.current = {
        fingerprint,
        idempotencyKey: crypto.randomUUID(),
      };
    }

    setRfqLoading(true);
    setRfqError('');
    setCatalogueMessage('');
    try {
      const result = await requestQuotations({
        idempotencyKey: rfqAttemptRef.current.idempotencyKey,
        listingIds: sortedListingIds,
        quantity: rfqQuantity,
        requirementSummary: cleanSummary.slice(0, 2000),
        deliveryLocation: cleanLocation.slice(0, 200),
        ...(cleanDate ? { requiredByDate: cleanDate } : {}),
        buyerConfirmation: true,
      });
      const summaryNames = result.quotations.map((q) => `${q.supplierCompanyName} (${q.quoteId.slice(0, 8)}…)`).join(', ');
      setCatalogueMessage(`Quotation requests sent to ${result.quotations.length} authorized supplier(s): ${summaryNames}. Suppliers must confirm price and stock before an offer is treated as confirmed.`);
      setLastRfqConfirmedCount(result.quotations.length);
      setSelectedListings([]);
      setRfqModalOpen(false);
      setRfqConfirmed(false);
      rfqAttemptRef.current = null;
      await refreshQuotations();
    } catch (error) {
      setRfqError(error instanceof Error ? error.message : 'Unable to request quotations.');
    } finally {
      setRfqLoading(false);
    }
  };

  const networkWorkflowStage: NetworkWorkflowStage = catalogueLoading
    ? 'searching'
    : catalogueSearchError
      ? 'error'
      : lastRfqConfirmedCount > 0
        ? 'confirmed'
        : catalogueResults.length > 0
          ? 'results'
          : 'idle';

  return (
    <DashboardLayout
      forcedRole="buyer"
      title="Buyer AI — Spare Part Requirement"
    >
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <Link
              to="/buyer"
              className="inline-flex items-center gap-1.5 text-xs text-[#9AA9C2] hover:text-[#00D5FF] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Overview
            </Link>

            <h2 className="text-2xl font-bold font-display text-[#F5F7FF]">
              Submit Spare Part Requirement
            </h2>

            <p className="text-sm text-[#9AA9C2] mt-1">
              Provide your part model number, a clear reference photo, and
              technical details for procurement processing.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-[#397BFF]/35 bg-[#397BFF]/10 px-3 py-1.5 text-[11px] font-mono-tech text-[#00D5FF] self-start">
            <Bot className="w-3.5 h-3.5" />
            <span>BUYER AI INTAKE</span>
          </div>
        </div>

        {submitted ? (
          <GlassCard glowColor="emerald" className="p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-3">
              <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 p-2.5 text-[#22C98A]">
                <CheckCircle2 className="w-6 h-6" />
              </div>

              <div>
                <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#22C98A]">
                  Enquiry Submitted • {submitted.enquiryId}
                </span>

                <h3 className="text-xl font-bold font-display text-[#F5F7FF] mt-0.5">
                  Spare Part Requirement Saved
                </h3>

                <p className="text-xs sm:text-sm text-[#9AA9C2] mt-1">
                  Your requirement was submitted successfully. If you attached a photo, you can ask Gemini to analyze visible part features and markings below. Image analysis is advisory, not proof of exact compatibility or stock.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 rounded-2xl border border-white/10 bg-[#0C1324] p-5">
              <div className="md:col-span-4">
                <p className="text-[11px] font-mono-tech uppercase text-[#9AA9C2] mb-2">
                  Model Photo
                </p>

                {submitted.previewUrl ? (
                  <>
                    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#070B16] aspect-square flex items-center justify-center">
                      <img
                        src={submitted.previewUrl}
                        alt={`Uploaded spare part ${submitted.modelNumber}`}
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <p className="mt-2 text-[11px] text-[#9AA9C2] truncate">
                      {submitted.photoName}
                    </p>
                  </>
                ) : (
                  <div className="aspect-square rounded-xl border border-dashed border-white/15 bg-[#070B16] flex flex-col items-center justify-center text-center p-4">
                    <ImagePlus className="w-8 h-8 text-[#9AA9C2] mb-3" />
                    <p className="text-sm text-[#9AA9C2]">No photo attached</p>
                    <p className="text-xs text-[#697B96] mt-1">
                      Your enquiry was submitted without an image.
                    </p>
                  </div>
                )}
              </div>

              <div className="md:col-span-8 space-y-4">
                <div>
                  <span className="text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                    Confirmed Buyer-Provided Information
                  </span>

                  <p className="mt-1 text-base font-mono-tech font-semibold text-[#00D5FF]">
                    {activeContext.modelNumber}
                  </p>
                  {activeContext.partNumber && <p className="mt-1 text-xs text-slate-300">Part number: {activeContext.partNumber}</p>}
                  {activeContext.brand && <p className="mt-1 text-xs text-slate-300">Brand: {activeContext.brand}</p>}
                  <p className="mt-1 text-xs text-slate-300">Required quantity: {activeContext.quantity}</p>
                </div>

                <div>
                  <span className="text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                    Spare Part Description
                  </span>

                  <p className="mt-1 text-sm text-[#F5F7FF] leading-relaxed whitespace-pre-line">
                    {activeContext.description}
                  </p>
                </div>

                <div className="rounded-xl border border-[#397BFF]/25 bg-[#397BFF]/10 px-3.5 py-2.5 text-xs text-[#9AA9C2] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#00D5FF] shrink-0" />

                  <span>
                    Enquiry status:{' '}
                    <strong className="text-[#00D5FF]">
                      {submitted.status}
                    </strong>
                    . Reference ID:{' '}
                    <strong className="text-[#F5F7FF]">
                      {submitted.enquiryId}
                    </strong>
                    .
                  </span>
                </div>
              </div>
            </div>

            {submitted.photoName && <div className="rounded-xl border border-cyan-400/20 bg-[#091222] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-white">AI Image Inspection (Advisory)</h4>
                  <p className="mt-1 text-xs text-slate-400">Inspects your uploaded photo for visible markings. AI suggestions never replace your confirmed part details automatically.</p>
                </div>
                <button type="button" onClick={handleAnalyzeImage} disabled={imageAnalysisLoading} className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                  {imageAnalysisLoading ? 'Analyzing image…' : imageAnalysis ? 'Analyze again' : 'Analyze uploaded image'}
                </button>
              </div>
              {imageAnalysisError && <p role="alert" className="text-xs text-rose-300">{imageAnalysisError}</p>}
              {imageAnalysis && <div className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/20 p-3 text-sm leading-relaxed text-slate-200" aria-live="polite">{imageAnalysis}</div>}
              {extractedData && (
                <div className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-200">Review & Confirm Extracted Suggestions</span>
                    <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] uppercase text-slate-200">Confidence: {extractedData.confidence}</span>
                  </div>
                  {(extractedData.is_uncertain || extractedData.needs_buyer_confirmation.length > 0) && (
                    <p className="text-xs text-amber-200">
                      Uncertain details detected — please verify or correct the fields below before applying them to catalogue search.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-300 mb-1">Confirmed / Suggested Part Number</label>
                      <input type="text" maxLength={80} value={reviewPartNumber} onChange={(e) => { setReviewPartNumber(e.target.value); setSuggestionsApplied(false); }} placeholder="Confirm or enter part number" className="w-full rounded-lg border border-white/15 bg-[#070B16] px-3 py-2 text-white focus:border-[#00D5FF] focus:outline-none" />
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1">Confirmed / Suggested Brand</label>
                      <input type="text" maxLength={80} value={reviewBrand} onChange={(e) => { setReviewBrand(e.target.value); setSuggestionsApplied(false); }} placeholder="Confirm or enter brand" className="w-full rounded-lg border border-white/15 bg-[#070B16] px-3 py-2 text-white focus:border-[#00D5FF] focus:outline-none" />
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1">Confirmed / Suggested Machine Model</label>
                      <input type="text" maxLength={100} value={reviewModel} onChange={(e) => { setReviewModel(e.target.value); setSuggestionsApplied(false); }} placeholder="Confirm or enter machine model" className="w-full rounded-lg border border-white/15 bg-[#070B16] px-3 py-2 text-white focus:border-[#00D5FF] focus:outline-none" />
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1">Extra Search Keywords</label>
                      <input type="text" maxLength={200} value={reviewKeywords} onChange={(e) => { setReviewKeywords(e.target.value); setSuggestionsApplied(false); }} placeholder="e.g. bearing seal spindle" className="w-full rounded-lg border border-white/15 bg-[#070B16] px-3 py-2 text-white focus:border-[#00D5FF] focus:outline-none" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" onClick={handleConfirmSuggestions} className="rounded-xl bg-[#22C98A] px-4 py-2 text-xs font-semibold text-[#06120D]">
                      Confirm & Apply to Search
                    </button>
                    {suggestionsApplied && <span className="text-xs text-[#22C98A]">Confirmed details applied to catalogue search below.</span>}
                  </div>
                </div>
              )}
            </div>}

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/buyer/enquiries"
                className="glow-button inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-5 py-2.5 text-sm font-semibold text-white"
              >
                View My Enquiries
              </Link>

              <Link
                to={`/buyer/orders?new=1&enquiryId=${encodeURIComponent(submitted.enquiryId)}&model=${encodeURIComponent(submitted.modelNumber)}&part=${encodeURIComponent(submitted.partNumber)}&brand=${encodeURIComponent(submitted.brand)}&qty=${submitted.quantity}&desc=${encodeURIComponent(submitted.description.slice(0, 400))}`}
                className="inline-flex items-center justify-center rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-5 py-2.5 text-sm font-semibold text-[#22C98A] hover:bg-[#22C98A]/25"
              >
                Create Order &amp; Discover Suppliers
              </Link>

              {displayedCatalogueResults.length > 0 && (
                <button
                  type="button"
                  onClick={handleOpenAuthorizeCalling}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  <PhoneCall className="w-4 h-4" />
                  Authorize AI Agent to Make Calls ({displayedCatalogueResults.length})
                </button>
              )}

              <button
                type="button"
                onClick={handleSubmitAnother}
                className="rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-[#F5F7FF] hover:bg-white/10 transition-colors cursor-pointer"
              >
                Submit Another Requirement
              </button>
            </div>
          </GlassCard>
        ) : (
          <GlassCard glowColor="cyan" className="p-6 sm:p-8">
            <form
              onSubmit={handleSubmit}
              noValidate
              className="space-y-6"
            >
              {/* A. Model Number */}
              <div>
                <label
                  htmlFor="model-number"
                  className="block text-sm font-semibold text-[#F5F7FF] mb-2"
                >
                  Model Number <span className="text-[#FF5368]">*</span>
                </label>

                <input
                  id="model-number"
                  type="text"
                  maxLength={100}
                  value={modelNumber}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setModelNumber(e.target.value);
                    attemptRef.current = null;

                    if (errors.modelNumber && e.target.value.trim()) {
                      setErrors((prev) => ({
                        ...prev,
                        modelNumber: undefined,
                      }));
                    }
                  }}
                  placeholder="Enter the spare part or machine model number"
                  aria-invalid={Boolean(errors.modelNumber)}
                  aria-describedby={
                    errors.modelNumber ? 'model-number-error' : undefined
                  }
                  className={`w-full rounded-xl border bg-[#0C1324] px-4 py-3 text-sm font-mono-tech text-[#F5F7FF] placeholder-[#9AA9C2]/65 focus:outline-none transition-colors ${
                    errors.modelNumber
                      ? 'border-[#FF5368] focus:border-[#FF5368]'
                      : 'border-white/15 focus:border-[#00D5FF]'
                  }`}
                />

                {errors.modelNumber && (
                  <p
                    id="model-number-error"
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs text-[#FF5368]"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errors.modelNumber}</span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="part-number" className="block text-sm font-semibold text-[#F5F7FF] mb-2">
                    Spare Part Number <span className="text-[#9AA9C2]">(Optional)</span>
                  </label>
                  <input
                    id="part-number"
                    type="text"
                    maxLength={80}
                    value={partNumber}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setPartNumber(event.target.value);
                      attemptRef.current = null;
                    }}
                    placeholder="Enter the exact part number if known"
                    aria-invalid={Boolean(errors.partNumber)}
                    className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-4 py-3 text-sm font-mono-tech text-[#F5F7FF] placeholder-[#9AA9C2]/65 focus:border-[#00D5FF] focus:outline-none"
                  />
                  {errors.partNumber && <p role="alert" className="mt-2 text-xs text-[#FF5368]">{errors.partNumber}</p>}
                </div>
                <div>
                  <label htmlFor="part-brand" className="block text-sm font-semibold text-[#F5F7FF] mb-2">
                    Brand <span className="text-[#9AA9C2]">(Optional)</span>
                  </label>
                  <input
                    id="part-brand"
                    type="text"
                    maxLength={80}
                    value={brand}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setBrand(event.target.value);
                      attemptRef.current = null;
                    }}
                    placeholder="e.g. SKF, Bosch, SMC"
                    aria-invalid={Boolean(errors.brand)}
                    className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-4 py-3 text-sm text-[#F5F7FF] placeholder-[#9AA9C2]/65 focus:border-[#00D5FF] focus:outline-none"
                  />
                  {errors.brand && <p role="alert" className="mt-2 text-xs text-[#FF5368]">{errors.brand}</p>}
                </div>
                <div>
                  <label htmlFor="required-quantity" className="block text-sm font-semibold text-[#F5F7FF] mb-2">
                    Required Quantity <span className="text-[#FF5368]">*</span>
                  </label>
                  <input
                    id="required-quantity"
                    type="number"
                    min={1}
                    max={1000000}
                    step={1}
                    value={quantity}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setQuantity(event.target.value === '' ? 0 : Number(event.target.value));
                      attemptRef.current = null;
                    }}
                    aria-invalid={Boolean(errors.quantity)}
                    className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-4 py-3 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                  />
                  {errors.quantity && <p role="alert" className="mt-2 text-xs text-[#FF5368]">{errors.quantity}</p>}
                </div>
              </div>

              {/* B. Model Photo */}
              <div>
                <label
                  htmlFor="model-photo-input"
                  className="block text-sm font-semibold text-[#F5F7FF] mb-2"
                >
                  Upload Model Photo <span className="text-[#9AA9C2]">(Optional)</span>
                </label>

                <input
                  id="model-photo-input"
                  ref={fileInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  disabled={isSubmitting}
                  className="hidden"
                />

                {!previewUrl ? (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => fileInputRef.current?.click()}
                    className={`w-full rounded-2xl border-2 border-dashed bg-[#0C1324]/85 px-6 py-10 text-center transition-colors cursor-pointer hover:border-[#00D5FF] hover:bg-[#0C1324] ${
                      errors.modelPhoto
                        ? 'border-[#FF5368]'
                        : 'border-[#397BFF]/35'
                    }`}
                  >
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#00D5FF]/30 bg-[#00D5FF]/10 text-[#00D5FF] mb-3">
                      <ImagePlus className="w-6 h-6" />
                    </div>

                    <p className="text-sm font-semibold text-[#F5F7FF]">
                      Click to upload a spare part or nameplate photo (optional)
                    </p>

                    <p className="text-xs text-[#9AA9C2] mt-1">
                      Supported formats: JPG, JPEG, PNG, WEBP (max 10 MB)
                    </p>
                  </button>
                ) : (
                  <div className="rounded-2xl border border-white/15 bg-[#0C1324] p-4 space-y-4">
                    <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                      <div className="h-36 w-full sm:w-48 overflow-hidden rounded-xl border border-white/10 bg-[#070B16] flex items-center justify-center shrink-0">
                        <img
                          src={previewUrl}
                          alt="Selected spare part preview"
                          className="h-full w-full object-contain"
                        />
                      </div>

                      <div className="flex-1 min-w-0 space-y-3">
                        <div>
                          <p className="text-xs font-mono-tech uppercase text-[#00D5FF]">
                            Selected Image Preview
                          </p>

                          <p className="text-sm font-medium text-[#F5F7FF] truncate mt-0.5">
                            {selectedFile?.name}
                          </p>

                          {selectedFile && (
                            <p className="text-xs text-[#9AA9C2] mt-0.5">
                              {(selectedFile.size / 1024).toFixed(1)} KB
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={handleReplacePhoto}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#397BFF]/40 bg-[#397BFF]/15 px-3.5 py-2 text-xs font-semibold text-[#F5F7FF] hover:bg-[#397BFF]/25 transition-colors cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Replace Image
                          </button>

                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={handleRemovePhoto}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF5368]/35 bg-[#FF5368]/10 px-3.5 py-2 text-xs font-semibold text-[#FF5368] hover:bg-[#FF5368]/20 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove Image
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {errors.modelPhoto && (
                  <p
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs text-[#FF5368]"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errors.modelPhoto}</span>
                  </p>
                )}
              </div>

              {/* C. Model Description */}
              <div>
                <label
                  htmlFor="model-description"
                  className="block text-sm font-semibold text-[#F5F7FF] mb-2"
                >
                  Describe the Spare Part <span className="text-[#FF5368]">*</span>
                </label>

                <textarea
                  id="model-description"
                  rows={5}
                  maxLength={3000}
                  value={description}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    attemptRef.current = null;

                    if (errors.description && e.target.value.trim()) {
                      setErrors((prev) => ({
                        ...prev,
                        description: undefined,
                      }));
                    }
                  }}
                  placeholder="Describe the part, specifications, machine name, dimensions or other details"
                  aria-invalid={Boolean(errors.description)}
                  aria-describedby={
                    errors.description ? 'model-description-error' : undefined
                  }
                  className={`w-full rounded-xl border bg-[#0C1324] px-4 py-3 text-sm text-[#F5F7FF] placeholder-[#9AA9C2]/65 focus:outline-none transition-colors resize-y ${
                    errors.description
                      ? 'border-[#FF5368] focus:border-[#FF5368]'
                      : 'border-white/15 focus:border-[#00D5FF]'
                  }`}
                />

                {errors.description && (
                  <p
                    id="model-description-error"
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs text-[#FF5368]"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errors.description}</span>
                  </p>
                )}
              </div>

              {submissionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FF5368]/35 bg-[#FF5368]/10 px-4 py-3 text-sm text-[#FF8B99]"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Submission was not confirmed</p>
                      <p className="mt-1 break-words">{submissionError}</p>
                      <p className="mt-1 text-xs text-[#9AA9C2]">
                        Your form is preserved. You can retry the same submission.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-white/10 pt-5">
                <p className="text-xs text-[#9AA9C2]">
                  Enter the machine model, optional part number, quantity, and description. Attach a reference photo if needed, then search matching suppliers below.
                </p>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="glow-button inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3 text-sm font-semibold text-white cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Submitting...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Submit Requirement</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </GlassCard>
        )}
      </div>
      <GlassCard className="mt-6 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white">Search supplier catalogue</h3>
            <p className="mt-1 text-xs text-slate-400">Matches are catalogue suggestions sorted by nearest straight-line distance when buyer location is active.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowNetworkViz((v) => !v)}
              className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              {showNetworkViz ? 'Hide 3D AI Workflow' : '3D AI Workflow'}
            </button>
            <button type="button" onClick={handleAskBuyerAgentSearch} className="rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/20">
              Ask Buyer AI Agent
            </button>
            <button type="button" onClick={handleCatalogueSearch} disabled={catalogueLoading} className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
              {catalogueLoading ? 'Searching…' : 'Search catalogue'}
            </button>
          </div>
        </div>

        {showNetworkViz && (
          <div className="rounded-2xl border border-white/10 bg-[#070B16] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>Live State-Linked Workflow: Buyer Request → Buyer Agent → Gateway → Supplier Nodes</span>
              <span className="font-mono-tech uppercase text-cyan-300">State: {networkWorkflowStage}</span>
            </div>
            <Suspense fallback={<div className="h-72 flex items-center justify-center text-xs text-slate-400">Loading 3D workflow view…</div>}>
              <LazyAgentNetwork3D
                className="h-72"
                workflowStage={networkWorkflowStage}
                matchCount={catalogueResults.length}
                selectedCount={selectedListings.length}
              />
            </Suspense>
          </div>
        )}

        <BuyerLocationBar compact />

        {(activeContext.modelNumber || activeContext.partNumber || activeContext.brand) && (
          <p className="text-[11px] text-slate-400">
            Active search criteria: {activeContext.modelNumber ? `Model ${activeContext.modelNumber}` : ''}{activeContext.partNumber ? ` · Part ${activeContext.partNumber}` : ''}{activeContext.brand ? ` · Brand ${activeContext.brand}` : ''} · Qty {activeContext.quantity}
          </p>
        )}

        {catalogueResults.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#091222] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Distance filters">
              {DISTANCE_FILTERS.map((opt) => {
                const active = distanceFilterKm === opt.value;
                const disabled = opt.value !== null && !buyerLocation;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={disabled}
                    onClick={() => setDistanceFilterKm(opt.value)}
                    title={disabled ? 'Set buyer location first to filter by radius' : opt.label}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setShowResultsMap((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-cyan-200 hover:bg-white/10 cursor-pointer"
            >
              <MapPin className="h-3.5 w-3.5" />
              {showResultsMap ? 'Hide Map View' : 'Show Map View'}
            </button>
          </div>
        )}

        {catalogueMessage && <p role="status" className="text-xs text-cyan-200">{catalogueMessage}</p>}

        {displayedCatalogueResults.length > 0 && (() => {
          const matchedSupplierNames = [...new Set(displayedCatalogueResults.map((item) => item.companyName).filter(Boolean))];
          const eligiblePrepared = callPrepSuppliers.filter((s) => s.aiCallEligible);
          const readinessSummary = callPrepLoading
            ? 'Checking supplier call consent and voice channel readiness…'
            : callPrepError
              ? callPrepError
              : callPrepRealReadiness?.providerReady && callPrepRealReadiness.allowlistConfigured
                ? `${eligiblePrepared.length} of ${callPrepSuppliers.length} top supplier(s) opted in · Simulated Demo active & Real Test ready (${callPrepRealReadiness.maskedAllowlistPhone || 'Allowlist configured'}).`
                : `${eligiblePrepared.length} of ${callPrepSuppliers.length} top supplier(s) opted in · ${callPrepIsDemo || callPrepMode === 'mock_demo' ? 'Simulated Demo Mode ready (no real phone calls)' : 'Mock demo ready; real PSTN calls require live provider config'}.`;
          return (
            <div
              id="ai-supplier-calling"
              className="rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/10 via-[#091526] to-cyan-500/10 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider text-emerald-200">
                      <PhoneCall className="h-3 w-3" />
                      AI SUPPLIER CALLING
                    </span>
                    <span className="text-xs font-semibold text-white">
                      {displayedCatalogueResults.length} matched supplier{displayedCatalogueResults.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    Matched suppliers:{' '}
                    <strong className="text-white">
                      {matchedSupplierNames.slice(0, 6).join(', ')}
                      {matchedSupplierNames.length > 6 ? ` +${matchedSupplierNames.length - 6} more` : ''}
                    </strong>
                  </p>
                  <p className="text-xs text-cyan-200">
                    Call readiness: {readinessSummary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenAuthorizeCalling}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500 transition cursor-pointer shrink-0"
                >
                  <PhoneCall className="h-4 w-4" />
                  Authorize AI Agent to Make Calls
                </button>
              </div>
              {callPrepSuppliers.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {callPrepSuppliers.map((supplier) => (
                    <div
                      key={supplier.listingId}
                      className={`inline-flex flex-col rounded-lg border px-2.5 py-1 text-[11px] ${
                        supplier.aiCallEligible
                          ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-amber-400/25 bg-[#070B16] text-amber-100'
                      }`}
                    >
                      <span>
                        {supplier.supplierCompanyName} ·{' '}
                        {supplier.aiCallEligible ? 'Opted In (Call Eligible)' : 'Not Opted In (Practice Simulation Available)'}
                      </span>
                      {!supplier.aiCallEligible && supplier.ineligibleReason && (
                        <span className="text-[10px] text-slate-300">{supplier.ineligibleReason}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {catalogueResults.length > 0 && buyerLocation && (
          <p className="text-[11px] text-slate-400">
            Showing {displayedCatalogueResults.length} of {catalogueResults.length} match(es) sorted nearest-first. Distances are approximate straight-line distance, not road driving distance.
          </p>
        )}

        <div className="space-y-2.5">
          {displayedCatalogueResults.map((item) => {
            const addr = formatSupplierAddress(item);
            const issuedQuote = recentQuotations.find(
              (q) => q.listingId === item.listingId && q.status === 'issued' && typeof q.quotedUnitPrice === 'number',
            );
            const coords = item.hasCoordinates
              ? { latitude: item.latitude as number, longitude: item.longitude as number }
              : null;
            return (
              <div key={item.listingId} className={`rounded-xl border p-3.5 transition ${focusedSupplierId === item.listingId ? 'border-[#00D5FF]/60 bg-[#0B172B]' : 'border-white/10 bg-[#091222]'}`}>
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${item.companyName} ${item.partNumber}`}
                    checked={selectedListings.includes(item.listingId)}
                    onChange={(event) =>
                      setSelectedListings((current) =>
                        event.target.checked
                          ? [...current, item.listingId]
                          : current.filter((id) => id !== item.listingId),
                      )
                    }
                    className="mt-1 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                        <span>{item.companyName}</span>
                        <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-normal text-cyan-200">
                          {item.verificationStatus}
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.distanceKm !== null
                            ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                            : 'border border-white/15 bg-white/5 text-slate-300'
                        }`}
                      >
                        {item.distanceKm !== null
                          ? `${formatDistanceKm(item.distanceKm)} (approx. straight-line)`
                          : !item.hasCoordinates
                            ? 'Location not available'
                            : 'Set buyer location for distance'}
                      </span>
                    </div>

                    <div className="text-xs text-slate-200">
                      <strong className="text-[#00D5FF]">{item.productName}</strong> · Part #{item.partNumber} · {item.brand}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-300">
                      <div>
                        <span className="text-slate-400">Stock availability:</span>{' '}
                        <strong className="text-white">{item.availability.replaceAll('_', ' ')}</strong> · Lead time {item.leadTimeDays}d
                      </div>
                      <div>
                        <span className="text-slate-400">Price:</span>{' '}
                        {issuedQuote
                          ? <strong className="text-emerald-300">{issuedQuote.currency || 'INR'} {issuedQuote.quotedUnitPrice} (Quoted)</strong>
                          : <span className="text-amber-200">Confirm via quotation request</span>}
                      </div>
                    </div>

                    <div className="text-xs text-slate-400">
                      <span className="text-slate-500">Shop address:</span> {addr}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
                        item.callConsentEligible
                          ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                          : 'border-amber-400/30 bg-amber-500/10 text-amber-200'
                      }`}>
                        <PhoneCall className="h-3 w-3" />
                        {item.callConsentEligible ? 'AI Call Eligible' : 'Call Opt-In Pending'}
                      </span>
                      {item.maskedPhone && (
                        <span className="font-mono-tech text-slate-300">
                          Contact: {maskPhoneDisplay(item.maskedPhone)}
                        </span>
                      )}
                      {item.supplierName && item.supplierName !== item.companyName && (
                        <span className="text-slate-400">Contact person: {item.supplierName}</span>
                      )}
                    </div>

                    {item.compatibleModels.length > 0 && (
                      <div className="text-[11px] text-slate-300">
                        Compatible models: {item.compatibleModels.join(', ')} · Matched by {item.matchReasons.join(', ')}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {coords ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setFocusedSupplierId(item.listingId);
                              setShowResultsMap(true);
                              mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#00D5FF]/35 bg-[#00D5FF]/10 px-2.5 py-1 text-[11px] font-semibold text-[#00D5FF] hover:bg-[#00D5FF]/20 cursor-pointer"
                          >
                            <MapPin className="h-3 w-3" />
                            View on map
                          </button>
                          <a
                            href={buildOpenStreetMapDirectionsUrl(coords, buyerLocation)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:underline"
                          >
                            <span>Directions (OSM)</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Map pin unavailable (supplier has not saved shop coordinates)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {catalogueResults.length > 0 && displayedCatalogueResults.length === 0 && (
            <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-4 text-xs text-amber-200">
              No matching suppliers found within {distanceFilterKm} km. Select &quot;All suppliers&quot; to include distant or unpinned suppliers.
            </p>
          )}
        </div>

        {catalogueResults.length > 0 && showResultsMap && (
          <div ref={mapSectionRef} className="pt-2 border-t border-white/10 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#00D5FF]">
                Nagpur Supplier &amp; Buyer Location Map (OpenStreetMap)
              </h4>
              <span className="text-[11px] text-slate-400">
                {mapPins.length} supplier(s) pinned
                {displayedCatalogueResults.length - mapPins.length > 0
                  ? ` · ${displayedCatalogueResults.length - mapPins.length} without coordinates`
                  : ''}
              </span>
            </div>
            <NagpurMap
              mode="results"
              heightClassName="h-80"
              buyerLocation={buyerLocation}
              suppliers={mapPins}
              focusedSupplierId={focusedSupplierId}
            />
          </div>
        )}

        {catalogueResults.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span>{selectedListings.length} supplier(s) selected · quantity {activeContext.quantity}</span>
            <button type="button" onClick={() => setSelectedListings(displayedCatalogueResults.map((r) => r.listingId))} className="text-cyan-300 hover:underline">Select all visible</button>
            {selectedListings.length > 0 && <button type="button" onClick={() => setSelectedListings([])} className="text-slate-300 hover:underline">Clear</button>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleOpenAuthorizeCalling} disabled={!displayedCatalogueResults.length} className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer">
              <PhoneCall className="h-3.5 w-3.5" /> Authorize AI Agent to Make Calls
            </button>
            <button type="button" onClick={openRfqReviewModal} disabled={!selectedListings.length || rfqLoading} className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">Review & Request Quotes</button>
          </div>
        </div>}
      </GlassCard>

      <GlassCard className="mt-6 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white">My Submitted Quotation Requests</h3>
            <p className="mt-1 text-xs text-slate-400">Your submitted quotation requests and supplier statuses.</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void refreshQuotations()} className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10">Refresh</button>
            <Link to="/buyer/quotations" className="rounded-xl bg-[#397BFF]/20 border border-[#397BFF]/40 px-3 py-1.5 text-xs font-semibold text-[#00D5FF]">Open Quotations Page</Link>
          </div>
        </div>
        {quotationsError && <p role="alert" className="text-xs text-rose-300">{quotationsError}</p>}
        {quotationsLoading ? (
          <p className="text-xs text-slate-400">Loading your submitted quotation requests…</p>
        ) : recentQuotations.length === 0 ? (
          <p className="text-xs text-slate-400">No quotation requests submitted yet. Select matching suppliers above to authorize your first request.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {recentQuotations.slice(0, 6).map((q) => (
              <div key={q.id} className="rounded-xl border border-white/10 bg-[#091222] p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tech text-[11px] text-[#00D5FF]">{q.quoteId || q.id}</span>
                  <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] uppercase text-amber-200">{q.status.replaceAll('_', ' ')}</span>
                </div>
                <p className="font-semibold text-white">{q.productName || 'Spare part'} {q.partNumber ? `(${q.partNumber})` : ''}</p>
                <p className="text-slate-300">Supplier: {q.supplierCompanyName || 'Supplier'}{q.brand ? ` · ${q.brand}` : ''}</p>
                <p className="text-slate-400">Requested qty: {q.requestedQuantity ?? '—'} · Delivery: {q.deliveryLocation || '—'}</p>
                <p className="text-[11px] text-slate-500">Submitted: {q.createdAt ? new Date(q.createdAt).toLocaleString() : '—'}</p>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <Modal
        isOpen={rfqModalOpen}
        onClose={() => !rfqLoading && setRfqModalOpen(false)}
        title="Review & Authorize Quotation Request"
        subtitle="Explicit buyer authorization is required. Quotation requests will be sent only to the selected suppliers below."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleRequestQuotes} className="space-y-4 text-xs">
          <div className="space-y-2 max-h-44 overflow-y-auto rounded-xl border border-white/10 bg-[#070B16] p-3">
            <p className="font-semibold text-[#F5F7FF]">Selected Suppliers & Parts ({selectedListings.length})</p>
            {catalogueResults
              .filter((item) => selectedListings.includes(item.listingId))
              .map((item) => (
                <div key={item.listingId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-[#0C1324] px-3 py-2">
                  <div>
                    <p className="font-semibold text-white">{item.companyName} · {item.location}</p>
                    <p className="text-slate-300">{item.productName} ({item.partNumber}) · {item.brand}</p>
                  </div>
                  <span className="text-[11px] text-cyan-200">{item.availability.replaceAll('_', ' ')}</span>
                </div>
              ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Required Quantity *</label>
              <input type="number" min={1} max={1000000} step={1} required value={rfqQuantity} disabled={rfqLoading} onChange={(e) => setRfqQuantity(e.target.value === '' ? 0 : Number(e.target.value))} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
            <div>
              <label className="block text-[#9AA9C2] mb-1">Required By Date (Optional)</label>
              <input type="date" value={rfqRequiredByDate} disabled={rfqLoading} onChange={(e) => setRfqRequiredByDate(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
            </div>
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Delivery Location *</label>
            <input type="text" required maxLength={200} value={rfqDeliveryLocation} disabled={rfqLoading} onChange={(e) => setRfqDeliveryLocation(e.target.value)} placeholder="City, State or Plant Address" className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Requirements & Message to Suppliers *</label>
            <textarea required maxLength={2000} rows={3} value={rfqNotes} disabled={rfqLoading} onChange={(e) => setRfqNotes(e.target.value)} className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF]" />
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-100">
            <input type="checkbox" checked={rfqConfirmed} disabled={rfqLoading} onChange={(e) => setRfqConfirmed(e.target.checked)} className="mt-0.5" />
            <span>I explicitly authorize PARTBRIDGE AI to send quotation requests to the {selectedListings.length} selected supplier(s) listed above.</span>
          </label>
          {rfqError && <p role="alert" className="text-xs text-rose-300">{rfqError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={rfqLoading} onClick={() => setRfqModalOpen(false)} className="rounded-xl border border-white/15 px-4 py-2.5 text-slate-300">Cancel</button>
            <button type="submit" disabled={rfqLoading || !rfqConfirmed || selectedListings.length === 0} className="rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white disabled:opacity-40">
              {rfqLoading ? 'Sending requests…' : `Send Quotation Requests to ${selectedListings.length} Supplier(s)`}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
