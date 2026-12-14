
import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ImagePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AgentChat } from '../components/AgentChat';
import { searchCatalogue, requestQuotations, type CatalogueResult } from '../firebase/functions';
import { useAuth } from '../context/AuthContext';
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

interface FormErrors {
  modelNumber?: string;
  modelPhoto?: string;
  description?: string;
}

interface SubmittedRequirement {
  enquiryId: string;
  modelNumber: string;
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
  const initialQuery = params.get('q') || '';

  const fileInputRef = useRef<HTMLInputElement>(null);
  const attemptRef = useRef<SubmissionAttempt | null>(null);

  const [modelNumber, setModelNumber] = useState(initialQuery);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitted, setSubmitted] = useState<SubmittedRequirement | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');
  const { profile } = useAuth();
  const [catalogueResults, setCatalogueResults] = useState<CatalogueResult[]>([]);
  const [selectedListings, setSelectedListings] = useState<string[]>([]);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [rfqLoading, setRfqLoading] = useState(false);
  const [catalogueMessage, setCatalogueMessage] = useState('');

  useEffect(() => {
    if (initialQuery) {
      setModelNumber(initialQuery);
    }
  }, [initialQuery]);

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
          description: trimmedDescription,
          ...(contentType ? {contentType} : {}),
        });
      }

      const session = attempt.session;

      if (!session.success || !session.enquiryId) {
        throw new Error('The backend could not create your enquiry.');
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
            'The backend returned an upload session without a selected photo. Please retry.',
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

      const confirmationPreviewUrl = file
        ? URL.createObjectURL(file)
        : null;

      setSubmitted({
        enquiryId: finalResponse.enquiryId,
        modelNumber: trimmedModelNumber,
        description: trimmedDescription,
        status: finalResponse.status || 'submitted',
        previewUrl: confirmationPreviewUrl,
        photoName: file?.name || null,
      });

      setModelNumber('');
      setDescription('');
      setSelectedFile(null);
      setPreviewUrl(null);

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      setErrors({});
      setSubmissionError('');
      attemptRef.current = null;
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
    setSubmissionError('');
    attemptRef.current = null;
  };

  const handleCatalogueSearch = async () => {
    if (!modelNumber.trim() && !description.trim()) {
      setCatalogueMessage('Enter a machine model number or part description first.');
      return;
    }
    setCatalogueLoading(true);
    setCatalogueMessage('');
    setSelectedListings([]);
    try {
      const result = await searchCatalogue({
        partNumber: modelNumber.trim() || undefined,
        machineModel: modelNumber.trim() || undefined,
        keywords: description.trim() || undefined,
        limit: 20,
      });
      setCatalogueResults(result.results);
      setCatalogueMessage(result.results.length ? `Found ${result.results.length} public catalogue match(es). Prices and exact stock are not shown until a supplier responds.` : 'No public catalogue matches were found. Try a part number or different keywords.');
    } catch (error) {
      setCatalogueMessage(error instanceof Error ? error.message : 'Catalogue search failed.');
    } finally {
      setCatalogueLoading(false);
    }
  };

  const handleRequestQuotes = async () => {
    if (selectedListings.length === 0 || rfqLoading) return;
    setRfqLoading(true);
    setCatalogueMessage('');
    try {
      const result = await requestQuotations({
        idempotencyKey: crypto.randomUUID(),
        listingIds: selectedListings,
        quantity: 1,
        requirementSummary: `${modelNumber.trim()} — ${description.trim()}`.slice(0, 2000),
        deliveryLocation: profile?.location || 'Location to be confirmed',
      });
      setCatalogueMessage(`Quotation requests submitted to ${result.quotations.length} selected supplier(s). Suppliers must confirm price and stock before an offer is treated as confirmed.`);
      setSelectedListings([]);
    } catch (error) {
      setCatalogueMessage(error instanceof Error ? error.message : 'Unable to request quotations.');
    } finally {
      setRfqLoading(false);
    }
  };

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
                  Your requirement was submitted successfully to the Firebase backend. AI image analysis and supplier matching will be
                  implemented in the next development stage.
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
                    Model Number
                  </span>

                  <p className="mt-1 text-base font-mono-tech font-semibold text-[#00D5FF]">
                    {submitted.modelNumber}
                  </p>
                </div>

                <div>
                  <span className="text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                    Spare Part Description
                  </span>

                  <p className="mt-1 text-sm text-[#F5F7FF] leading-relaxed whitespace-pre-line">
                    {submitted.description}
                  </p>
                </div>

                <div className="rounded-xl border border-[#397BFF]/25 bg-[#397BFF]/10 px-3.5 py-2.5 text-xs text-[#9AA9C2] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#00D5FF] shrink-0" />

                  <span>
                    Backend submission status:{' '}
                    <strong className="text-[#00D5FF]">
                      {submitted.status}
                    </strong>
                    . Your enquiry ID is{' '}
                    <strong className="text-[#F5F7FF]">
                      {submitted.enquiryId}
                    </strong>
                    .
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/buyer/enquiries"
                className="glow-button inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-5 py-2.5 text-sm font-semibold text-white"
              >
                View My Enquiries
              </Link>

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
                  Submit your model number and spare part description. A reference photo is optional. If attached, it will undergo secure image validation. Image-based part recognition is not active yet; use the secure catalogue search below to find supplier listings.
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
      <GlassCard className="mt-6 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white">Search supplier catalogue</h3>
            <p className="mt-1 text-xs text-slate-400">Search public part listings, then explicitly choose suppliers before sending an RFQ.</p>
          </div>
          <button type="button" onClick={handleCatalogueSearch} disabled={catalogueLoading} className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
            {catalogueLoading ? 'Searching…' : 'Search catalogue'}
          </button>
        </div>
        {catalogueMessage && <p role="status" className="mb-3 text-xs text-cyan-200">{catalogueMessage}</p>}
        <div className="space-y-2">
          {catalogueResults.map((item) => (
            <label key={item.listingId} className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-[#091222] p-3">
              <input type="checkbox" checked={selectedListings.includes(item.listingId)} onChange={(event) => setSelectedListings((current) => event.target.checked ? [...current, item.listingId] : current.filter((id) => id !== item.listingId))} className="mt-1" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-white">{item.productName} · {item.partNumber}</span>
                <span className="mt-1 block text-xs text-slate-400">{item.brand} · {item.companyName} · {item.location}</span>
                <span className="mt-1 block text-[11px] text-cyan-200">{item.availability.replaceAll('_', ' ')} · {item.matchReasons.join(', ')}</span>
              </span>
            </label>
          ))}
        </div>
        {catalogueResults.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-400">{selectedListings.length} supplier(s) selected · quantity 1 · delivery location: {profile?.location || 'to be confirmed'}</p>
          <button type="button" onClick={handleRequestQuotes} disabled={!selectedListings.length || rfqLoading} className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">{rfqLoading ? 'Sending requests…' : 'Request supplier quotes'}</button>
        </div>}
      </GlassCard>
      <div className="mt-6"><AgentChat title="Buyer AI Agent" /></div>
    </DashboardLayout>
  );
};
