// --------------------------------------------------------------------------
// validateCart — Validates cart contents before checkout
// --------------------------------------------------------------------------

interface CartItem {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  weight?: number;
}

interface CartValidationRequest {
  cartId: string;
  customerId: string;
  items: CartItem[];
  couponCode?: string;
}

interface ValidationIssue {
  field: string;
  sku?: string;
  message: string;
  severity: 'error' | 'warning';
}

interface CartValidationResult {
  valid: boolean;
  cartId: string;
  subtotal: number;
  itemCount: number;
  issues: ValidationIssue[];
}

const MAX_ITEMS_PER_ORDER = 50;
const MAX_QUANTITY_PER_SKU = 10;
const MIN_ORDER_AMOUNT = 0.50;
const MAX_ORDER_AMOUNT = 999_999.99;

const RESTRICTED_SKUS = new Set(['SKU-RECALL-001', 'SKU-DISC-2024', 'SKU-BANNED-X']);

function validateSingleItem(item: CartItem, index: number): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!item.sku || item.sku.trim().length === 0) {
    issues.push({ field: `items[${index}].sku`, message: 'SKU is required', severity: 'error' });
  }

  if (!Number.isInteger(item.quantity) || item.quantity < 1) {
    issues.push({ field: `items[${index}].quantity`, sku: item.sku, message: 'Quantity must be a positive integer', severity: 'error' });
  }

  if (item.quantity > MAX_QUANTITY_PER_SKU) {
    issues.push({ field: `items[${index}].quantity`, sku: item.sku, message: `Quantity exceeds maximum of ${MAX_QUANTITY_PER_SKU}`, severity: 'error' });
  }

  if (typeof item.unitPrice !== 'number' || item.unitPrice <= 0) {
    issues.push({ field: `items[${index}].unitPrice`, sku: item.sku, message: 'Unit price must be a positive number', severity: 'error' });
  }

  if (RESTRICTED_SKUS.has(item.sku)) {
    issues.push({ field: `items[${index}].sku`, sku: item.sku, message: 'This item has been discontinued and cannot be ordered', severity: 'error' });
  }

  return issues;
}

export async function validateCart(request: CartValidationRequest): Promise<CartValidationResult> {
  const { cartId, customerId, items, couponCode } = request;
  const issues: ValidationIssue[] = [];

  if (!cartId) {
    issues.push({ field: 'cartId', message: 'Cart ID is required', severity: 'error' });
  }

  if (!customerId) {
    issues.push({ field: 'customerId', message: 'Customer ID is required', severity: 'error' });
  }

  if (!items || items.length === 0) {
    issues.push({ field: 'items', message: 'Cart must contain at least one item', severity: 'error' });
    return { valid: false, cartId, subtotal: 0, itemCount: 0, issues };
  }

  if (items.length > MAX_ITEMS_PER_ORDER) {
    issues.push({ field: 'items', message: `Cart exceeds maximum of ${MAX_ITEMS_PER_ORDER} line items`, severity: 'error' });
  }

  // Check for duplicate SKUs
  const skuCounts = new Map<string, number>();
  for (const item of items) {
    skuCounts.set(item.sku, (skuCounts.get(item.sku) || 0) + 1);
  }
  for (const [sku, count] of skuCounts) {
    if (count > 1) {
      issues.push({ field: 'items', sku, message: `Duplicate SKU found ${count} times — consolidate into a single line`, severity: 'warning' });
    }
  }

  // Validate each item
  for (let i = 0; i < items.length; i++) {
    issues.push(...validateSingleItem(items[i], i));
  }

  // Calculate subtotal
  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const roundedSubtotal = Math.round(subtotal * 100) / 100;

  if (roundedSubtotal < MIN_ORDER_AMOUNT) {
    issues.push({ field: 'subtotal', message: `Order total $${roundedSubtotal} is below the minimum of $${MIN_ORDER_AMOUNT}`, severity: 'error' });
  }

  if (roundedSubtotal > MAX_ORDER_AMOUNT) {
    issues.push({ field: 'subtotal', message: `Order total $${roundedSubtotal} exceeds the maximum of $${MAX_ORDER_AMOUNT}`, severity: 'error' });
  }

  // Validate coupon format (if provided)
  if (couponCode && !/^[A-Z0-9\-]{4,20}$/.test(couponCode)) {
    issues.push({ field: 'couponCode', message: 'Invalid coupon code format', severity: 'error' });
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    valid: !hasErrors,
    cartId,
    subtotal: roundedSubtotal,
    itemCount,
    issues,
  };
}
