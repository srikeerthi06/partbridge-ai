export interface PartCodeNormalizationResult {
  rawText: string;
  normalizedText: string;
  detectedCodes: string[];
  detectedQuantity: number | null;
  changed: boolean;
  needsConfirmation: boolean;
  confirmationReason: string | null;
}

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const QUANTITY_PREFIX_WORDS = new Set(['qty', 'quantity', 'qnty', 'count']);
const QUANTITY_UNIT_WORDS = new Set([
  'piece',
  'pieces',
  'pc',
  'pcs',
  'unit',
  'units',
  'nos',
  'no',
  'set',
  'sets',
  'pair',
  'pairs',
  'box',
  'boxes',
  'item',
  'items',
]);
const HYPHEN_WORDS = new Set(['dash', 'hyphen', 'minus']);
const CODE_PREFIX_WORDS = new Set(['part', 'code', 'model', 'sku', 'number', 'no', 'pn', 'serial']);

function splitWordPunctuation(token: string): { leading: string; core: string; trailing: string } {
  const match = token.match(/^([^A-Za-z0-9]*)([A-Za-z0-9-]+)([^A-Za-z0-9]*)$/);
  if (!match) {
    return { leading: '', core: token, trailing: '' };
  }
  return { leading: match[1], core: match[2], trailing: match[3] };
}

function isSpokenDigit(core: string): boolean {
  return Object.prototype.hasOwnProperty.call(SPOKEN_DIGITS, core.toLowerCase());
}

function isSingleDigitChar(core: string): boolean {
  return /^[0-9]$/.test(core);
}

function isDigitLikeToken(core: string): boolean {
  return isSpokenDigit(core) || isSingleDigitChar(core);
}

function isSingleCodeLetter(core: string, prevCore: string, nextCore: string): boolean {
  if (!/^[A-Za-z]$/.test(core)) return false;
  // Treat lowercase English article "a" or pronoun "i" as prose unless clearly preceded by code context
  // or followed immediately by a digit/letter code chain.
  if (core === 'a' || core === 'i') {
    const prevIsCode = CODE_PREFIX_WORDS.has(prevCore.toLowerCase()) || isDigitLikeToken(prevCore) || /^[A-Z]$/.test(prevCore);
    const nextIsDigit = isDigitLikeToken(nextCore);
    return prevIsCode && nextIsDigit;
  }
  return true;
}

function isCodeChainToken(core: string, prevCore: string, nextCore: string): boolean {
  if (isDigitLikeToken(core)) return true;
  if (isSingleCodeLetter(core, prevCore, nextCore)) return true;
  return false;
}

function tokenToCodeChar(core: string): string {
  const lower = core.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SPOKEN_DIGITS, lower)) {
    return SPOKEN_DIGITS[lower];
  }
  if (/^[0-9]$/.test(core)) {
    return core;
  }
  return core.toUpperCase();
}

/**
 * Normalizes spoken industrial part numbers and model codes without altering raw input.
 *
 * Examples:
 * - "R two five zero six" -> "R2506"
 * - "SKF six two zero five" -> "SKF 6205"
 * - "HAAS V F two" -> "HAAS VF2"
 * - "O two five zero six" -> "O2506" (preserves letter O vs zero)
 */
export function normalizeSpokenPartCodes(rawInput: string): PartCodeNormalizationResult {
  const rawText = (rawInput || '').trim();
  if (!rawText) {
    return {
      rawText: '',
      normalizedText: '',
      detectedCodes: [],
      detectedQuantity: null,
      changed: false,
      needsConfirmation: false,
      confirmationReason: null,
    };
  }

  const rawTokens = rawText.split(/\s+/);
  const parsed = rawTokens.map(splitWordPunctuation);
  const outTokens: string[] = [];
  const detectedCodes: string[] = [];
  let detectedQuantity: number | null = null;
  let uncertainReason: string | null = null;

  let i = 0;
  while (i < parsed.length) {
    const cur = parsed[i];
    const prevCore = i > 0 ? parsed[i - 1].core : '';
    const nextCore = i + 1 < parsed.length ? parsed[i + 1].core : '';
    const curLower = cur.core.toLowerCase();

    // 1. Handle explicit quantity phrases so quantity digits never fuse into a part code.
    if (QUANTITY_PREFIX_WORDS.has(curLower) && i + 1 < parsed.length) {
      const qtyCandidate = parsed[i + 1];
      if (isSpokenDigit(qtyCandidate.core) || /^\d{1,5}$/.test(qtyCandidate.core)) {
        const qtyDigit = isSpokenDigit(qtyCandidate.core)
          ? SPOKEN_DIGITS[qtyCandidate.core.toLowerCase()]
          : qtyCandidate.core;
        const parsedQty = Number.parseInt(qtyDigit, 10);
        if (Number.isFinite(parsedQty) && parsedQty > 0) {
          detectedQuantity = parsedQty;
        }
        outTokens.push(rawTokens[i]);
        outTokens.push(`${qtyCandidate.leading}${qtyDigit}${qtyCandidate.trailing}`);
        i += 2;
        continue;
      }
    }

    // Also keep standalone number immediately before a unit word ("five pieces" -> "5 pieces").
    if (
      (isSpokenDigit(cur.core) || /^\d{1,5}$/.test(cur.core)) &&
      i + 1 < parsed.length &&
      QUANTITY_UNIT_WORDS.has(parsed[i + 1].core.toLowerCase())
    ) {
      const qtyStr = isSpokenDigit(cur.core) ? SPOKEN_DIGITS[curLower] : cur.core;
      const parsedQty = Number.parseInt(qtyStr, 10);
      if (Number.isFinite(parsedQty) && parsedQty > 0) {
        detectedQuantity = parsedQty;
      }
      outTokens.push(`${cur.leading}${qtyStr}${cur.trailing}`);
      i += 1;
      continue;
    }

    // 2. Detect contiguous runs of single spoken digits / single letters / explicit dashes.
    if (isCodeChainToken(cur.core, prevCore, nextCore)) {
      let end = i + 1;
      let hasDigit = isDigitLikeToken(cur.core);
      let hasLetter = /^[A-Za-z]$/.test(cur.core);
      let consumedLetterO = cur.core.toUpperCase() === 'O';
      let consumedHyphen = false;

      while (end < parsed.length) {
        const tok = parsed[end];
        const tokPrev = parsed[end - 1].core;
        const tokNext = end + 1 < parsed.length ? parsed[end + 1].core : '';
        const tokLower = tok.core.toLowerCase();

        // Stop before a quantity phrase like "... six quantity five".
        if (QUANTITY_PREFIX_WORDS.has(tokLower)) break;
        // Stop if current digit sits immediately before a unit word (e.g. "two pieces").
        if (
          end > i &&
          isDigitLikeToken(tok.core) &&
          end + 1 < parsed.length &&
          QUANTITY_UNIT_WORDS.has(parsed[end + 1].core.toLowerCase())
        ) {
          break;
        }

        if (HYPHEN_WORDS.has(tokLower) && end + 1 < parsed.length && isCodeChainToken(tokNext, tok.core, '')) {
          consumedHyphen = true;
          end += 1;
          continue;
        }

        if (isCodeChainToken(tok.core, tokPrev, tokNext)) {
          if (isDigitLikeToken(tok.core)) hasDigit = true;
          if (/^[A-Za-z]$/.test(tok.core)) {
            hasLetter = true;
            if (tok.core.toUpperCase() === 'O') consumedLetterO = true;
          }
          end += 1;
          continue;
        }
        break;
      }

      const endsWithHyphen = HYPHEN_WORDS.has(parsed[end - 1].core.toLowerCase());
      const effectiveEnd = endsWithHyphen ? end - 1 : end;

      // Require >= 2 code tokens containing a digit, or an explicit prefix ("part V F"),
      // to avoid mangling ordinary English words.
      const prevWasCodePrefix = CODE_PREFIX_WORDS.has(prevCore.toLowerCase());
      const shouldMerge =
        effectiveEnd - i >= 2 &&
        (hasDigit || (hasLetter && prevWasCodePrefix) || (hasLetter && consumedHyphen));

      if (shouldMerge) {
        let codeStr = '';
        for (let k = i; k < effectiveEnd; k += 1) {
          const piece = parsed[k].core;
          if (HYPHEN_WORDS.has(piece.toLowerCase())) {
            codeStr += '-';
          } else {
            codeStr += tokenToCodeChar(piece);
          }
        }
        const firstLeading = parsed[i].leading;
        const lastTrailing = parsed[effectiveEnd - 1].trailing;
        outTokens.push(`${firstLeading}${codeStr}${lastTrailing}`);
        detectedCodes.push(codeStr);
        if (consumedLetterO && hasDigit) {
          uncertainReason = 'Verify letter "O" vs digit "0" in the recognized code before sending.';
        }
        i = effectiveEnd;
        continue;
      }
    }

    // Preserve existing alphanumeric codes like "SKF", "HAAS", "6205-2RS", "VF2".
    if (/^(?=.*\d)[A-Za-z0-9-]{2,}$/.test(cur.core)) {
      const upper = cur.core.toUpperCase();
      detectedCodes.push(upper);
    }

    outTokens.push(rawTokens[i]);
    i += 1;
  }

  let normalizedText = outTokens.join(' ').replace(/\s+/g, ' ').trim();
  // Also preserve standard hyphenated formatting cleanup (e.g. "6,205-2RS" -> "6205-2RS", "6205-2 RS" -> "6205-2RS")
  normalizedText = normalizedText
    .replace(/\b(\d{1,2}),(\d{3})(-[A-Za-z0-9-]+)\b/g, '$1$2$3')
    .replace(/\b(\d{3,6}-\d{1,3})\s+([A-Za-z]{1,4}\b)/g, '$1$2');

  const changed = normalizedText !== rawText;
  const needsConfirmation = Boolean(uncertainReason) || (changed && detectedCodes.length > 0);
  const confirmationReason =
    uncertainReason ||
    (needsConfirmation
      ? `Normalized spoken code(s): ${detectedCodes.join(', ')}. Review and edit if needed before sending.`
      : null);

  return {
    rawText,
    normalizedText,
    detectedCodes: Array.from(new Set(detectedCodes)),
    detectedQuantity,
    changed,
    needsConfirmation,
    confirmationReason,
  };
}
