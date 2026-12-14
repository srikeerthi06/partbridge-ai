const fs = require("fs");

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function replaceOnce(source, pattern, replacement, label) {
  const matches = source.match(pattern);
  if (!matches || matches.length !== 1) {
    throw new Error(`${label}: expected exactly one match, found ${matches ? matches.length : 0}`);
  }
  return source.replace(pattern, replacement);
}

const backendPath = "functions/index.js";
let backend = read(backendPath);

backend = replaceOnce(
  backend,
  /const \{\s*validateObject,\s*requiredString,\s*validateEmail,\s*validateRequestSize,\s*\} = require\("\.\/security\/validation"\);/,
  `const {
  validateObject,
  requiredString,
  optionalString,
  validateEmail,
  validateRequestSize,
} = require("./security/validation");`,
  "Backend validation import"
);

backend = replaceOnce(
  backend,
  /function submittedResponse\(enquiryId\) \{[\s\S]*?\n\}/,
  `function submittedResponse(enquiryId) {
  return {
    success: true,
    enquiryId,
    status: "submitted",
    message: "Your enquiry was submitted successfully.",
  };
}`,
  "Submitted response"
);

const createFunction = `exports.createBuyerEnquiryUploadSession = onCall(
    {region: "asia-south1", maxInstances: 10, enforceAppCheck: false},
    async (request) => {
      const user = await requirePermission(request, "enquiries:create");

      if (user.role !== "buyer") {
        throw new HttpsError(
            "permission-denied",
            "Only buyers can create enquiries.",
        );
      }

      const data = request.data;
      validateRequestSize(data, 12000);
      validateObject(data, [
        "idempotencyKey",
        "modelNumber",
        "description",
        "contentType",
      ]);

      const idempotencyKey = requiredString(
          data.idempotencyKey, "idempotencyKey", 128,
      );
      const modelNumber = requiredString(
          data.modelNumber, "modelNumber", 100,
      ).toUpperCase();
      const description = requiredString(
          data.description, "description", 3000,
      );
      const contentType = optionalString(
          data.contentType, "contentType", 40,
      );

      if (
        contentType !== null &&
        !Object.prototype.hasOwnProperty.call(
            MIME_TO_EXTENSION, contentType,
        )
      ) {
        throw new HttpsError(
            "invalid-argument",
            "Only JPEG, PNG and WEBP images are accepted.",
        );
      }

      const requestData = {modelNumber, description, contentType};
      const crypto = require("node:crypto");
      const enquiryId = crypto.createHash("sha256")
          .update(\`\${user.uid}:\${idempotencyKey}\`)
          .digest("hex").slice(0, 32);

      const enquiryRef = getTenantCollection(user, "enquiries")
          .doc(enquiryId);

      const hasPhoto = contentType !== null;
      const uploadFileName = hasPhoto ?
        \`photo.\${MIME_TO_EXTENSION[contentType]}\` : null;
      const uploadPath = hasPhoto ?
        \`tenants/\${user.uid}/enquiry_uploads/\${enquiryId}/\${uploadFileName}\` :
        null;

      const existing = await enquiryRef.get();

      if (existing.exists) {
        const saved = existing.data();

        if (
          saved.buyerUid !== user.uid ||
          saved.modelNumber !== modelNumber ||
          saved.description !== description ||
          (saved.contentType || null) !== contentType
        ) {
          throw new HttpsError(
              "already-exists",
              "This request key belongs to a different enquiry.",
          );
        }

        if (saved.status === "submitted") {
          return submittedResponse(enquiryId);
        }

        if (hasPhoto && saved.status === "awaiting_upload") {
          return {
            success: true,
            enquiryId,
            status: "awaiting_upload",
            uploadPath,
            contentType,
          };
        }

        throw new HttpsError(
            "failed-precondition",
            "This enquiry session cannot be reused.",
        );
      }

      const reservation = await reserveIdempotency(
          user, "enquiry_create", idempotencyKey, requestData,
      );

      if (reservation.status === "replay") return reservation.result;

      if (reservation.status !== "acquired") {
        throw new HttpsError(
            "aborted",
            "This request is already being processed. Please retry shortly.",
        );
      }

      let created = false;

      try {
        await consumeRateLimit(user, "enquiry_create");

        if (!hasPhoto) {
          await db.runTransaction(async (transaction) => {
            const latest = await transaction.get(enquiryRef);

            if (latest.exists) {
              throw new HttpsError(
                  "already-exists",
                  "This enquiry already exists.",
              );
            }

            transaction.create(enquiryRef, {
              enquiryId,
              tenantId: user.tenantId,
              buyerUid: user.uid,
              status: "submitted",
              modelNumber,
              description,
              createdAt: FieldValue.serverTimestamp(),
              submittedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });

            const auditRef = getTenantCollection(user, "audit_logs").doc();

            transaction.create(auditRef, {
              actorUid: user.uid,
              actorRole: user.role,
              tenantId: user.tenantId,
              action: "enquiry.created",
              resourceType: "enquiry",
              resourceId: enquiryId,
              outcome: "success",
              createdAt: FieldValue.serverTimestamp(),
            });
          });

          created = true;
          const result = submittedResponse(enquiryId);

          await completeIdempotency(
              user, "enquiry_create", idempotencyKey,
              reservation.ownerToken, result,
          );

          return result;
        }

        await enquiryRef.create({
          enquiryId,
          tenantId: user.tenantId,
          buyerUid: user.uid,
          status: "awaiting_upload",
          modelNumber,
          description,
          contentType,
          uploadFileName,
          uploadPath,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 30 * 60 * 1000),
        });

        created = true;

        const result = {
          success: true,
          enquiryId,
          status: "awaiting_upload",
          uploadPath,
          contentType,
        };

        await completeIdempotency(
            user, "enquiry_create", idempotencyKey,
            reservation.ownerToken, result,
        );

        return result;
      } catch (error) {
        if (!created) {
          await releaseIdempotency(
              user, "enquiry_create", idempotencyKey,
              reservation.ownerToken,
          ).catch((releaseError) => {
            console.error("Idempotency release failed:", releaseError);
          });
        }

        if (error instanceof HttpsError) throw error;

        console.error("Enquiry creation failed:", error);
        throw new HttpsError(
            "internal",
            "Unable to create your enquiry.",
        );
      }
    },
);`;

backend = replaceOnce(
  backend,
  /exports\.createBuyerEnquiryUploadSession = onCall\([\s\S]*?\n\);\s*(?=exports\.finalizeBuyerEnquiry)/,
  createFunction + "\n\n",
  "Buyer enquiry backend function"
);

fs.writeFileSync(backendPath, backend);

const typesPath = "src/firebase/functions.ts";
let types = read(typesPath);

types = replaceOnce(
  types,
  /export interface CreateBuyerEnquiryRequest \{[\s\S]*?\n\}/,
  `export interface CreateBuyerEnquiryRequest {
  idempotencyKey: string;
  modelNumber: string;
  description: string;
  contentType?: string;
}`,
  "Frontend request interface"
);

fs.writeFileSync(typesPath, types);

const pagePath = "src/pages/BuyerAgentPage.tsx";
let page = read(pagePath);

page = replaceOnce(
  page,
  /interface SubmittedRequirement \{[\s\S]*?\n\}/,
  `interface SubmittedRequirement {
  enquiryId: string;
  modelNumber: string;
  description: string;
  status: string;
  previewUrl: string | null;
  photoName: string | null;
}`,
  "Submitted requirement interface"
);

page = replaceOnce(
  page,
  /  const validateForm = \(\): FormErrors => \{[\s\S]*?\n  \};\s*\n\s*const handleSubmit = async/,
  `  const validateForm = (): FormErrors => {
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

  const handleSubmit = async`,
  "Frontend validation function"
);

const submitFunction = `  const handleSubmit = async (e: React.FormEvent) => {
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

`;

page = replaceOnce(
  page,
  /  const handleSubmit = async \(e: React\.FormEvent\) => \{[\s\S]*?\n  \};\s*\n\s*const handleSubmitAnother/,
  submitFunction + "  const handleSubmitAnother",
  "Frontend submit function"
);

page = replaceOnce(
  page,
  /<div className="md:col-span-4">\s*<p className="text-\[11px\] font-mono-tech uppercase text-\[#9AA9C2\] mb-2">\s*Uploaded Model Photo\s*<\/p>[\s\S]*?<\/div>\s*(?=<div className="md:col-span-8 space-y-4">)/,
  `<div className="md:col-span-4">
                <p className="text-[11px] font-mono-tech uppercase text-[#9AA9C2] mb-2">
                  Model Photo
                </p>

                {submitted.previewUrl ? (
                  <>
                    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#070B16] aspect-square flex items-center justify-center">
                      <img
                        src={submitted.previewUrl}
                        alt={\`Uploaded spare part \${submitted.modelNumber}\`}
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

              `,
  "Confirmation photo section"
);

page = replaceOnce(
  page,
  /Your requirement and image were submitted to the Firebase\s*backend\./,
  "Your requirement was submitted successfully to the Firebase backend.",
  "Confirmation message"
);

page = replaceOnce(
  page,
  /Upload Model Photo <span className="text-\[#FF5368\]">\*<\/span>/,
  'Upload Model Photo <span className="text-[#9AA9C2]">(Optional)</span>',
  "Optional photo heading"
);

page = replaceOnce(
  page,
  /Click to upload a spare part or nameplate photo/,
  "Click to upload a spare part or nameplate photo (optional)",
  "Photo upload prompt"
);

page = replaceOnce(
  page,
  /Your enquiry is submitted through authenticated Firebase\s*services\. AI image analysis and live supplier matching are\s*not active yet\./,
  "Submit your model number and spare part description. A reference photo is optional. If attached, it will undergo secure image validation. AI image analysis and live supplier matching are not active yet.",
  "Form information message"
);

fs.writeFileSync(pagePath, page);

console.log("SUCCESS: All three files updated.");
