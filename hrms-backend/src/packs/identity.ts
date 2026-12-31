/** Country identity numbers kept on the employee record. Core code uses these names, not the schemes behind them. */
export const CLEARED_IDENTITY = {
  panNumber: null, aadhaarNumber: null, panBidx: null, aadhaarBidx: null, uan: null, esiNumber: null, statutoryIds: {},
} as const;
/** HP-4: keys that hold an identity number, for the audit log. */
export const IDENTITY_KEYS = /^(pan|panFull|uan|esiNumber|statutoryIds|iban|gstin|vendorGstin|vendorTaxId)$/i;
