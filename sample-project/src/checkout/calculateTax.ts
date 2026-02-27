// --------------------------------------------------------------------------
// calculateTax — Computes tax via an external tax-rate service
// --------------------------------------------------------------------------

interface TaxLineItem {
  sku: string;
  amount: number;
  quantity: number;
  category: 'physical' | 'digital' | 'service';
}

interface TaxRequest {
  orderId: string;
  shippingAddress: {
    line1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  items: TaxLineItem[];
}

interface TaxBreakdown {
  jurisdiction: string;
  rate: number;
  amount: number;
}

interface TaxResult {
  orderId: string;
  totalTax: number;
  breakdown: TaxBreakdown[];
  taxableAmount: number;
  exemptAmount: number;
  calculatedAt: string;
}

const TAX_SERVICE_URL = process.env.TAX_SERVICE_URL || 'https://tax-api.internal.acme.com';
const TAX_SERVICE_TIMEOUT_MS = 5_000;

async function fetchTaxRates(
  address: TaxRequest['shippingAddress'],
  items: TaxLineItem[]
): Promise<{ rates: TaxBreakdown[]; exemptSkus: string[] }> {
  // In production this calls the external tax-rate microservice.
  // The service has been experiencing elevated p99 latency (~4.8s)
  // since the provider migrated to a new data center.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TAX_SERVICE_TIMEOUT_MS);

  try {
    const response = await fetch(`${TAX_SERVICE_URL}/v2/rates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, items }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Tax service returned ${response.status}`);
    }

    return await response.json() as { rates: TaxBreakdown[]; exemptSkus: string[] };
  } finally {
    clearTimeout(timeout);
  }
}

export async function calculateTax(request: TaxRequest): Promise<TaxResult> {
  const { orderId, shippingAddress, items } = request;

  if (!shippingAddress || !shippingAddress.postalCode) {
    throw new Error('Shipping address with postal code is required for tax calculation');
  }

  if (!items || items.length === 0) {
    throw new Error('At least one item is required for tax calculation');
  }

  const { rates, exemptSkus } = await fetchTaxRates(shippingAddress, items);

  const exemptSet = new Set(exemptSkus);
  let taxableAmount = 0;
  let exemptAmount = 0;

  for (const item of items) {
    const lineTotal = item.amount * item.quantity;
    if (exemptSet.has(item.sku)) {
      exemptAmount += lineTotal;
    } else {
      taxableAmount += lineTotal;
    }
  }

  const totalTax = rates.reduce((sum, r) => sum + r.amount, 0);

  return {
    orderId,
    totalTax: Math.round(totalTax * 100) / 100,
    breakdown: rates,
    taxableAmount: Math.round(taxableAmount * 100) / 100,
    exemptAmount: Math.round(exemptAmount * 100) / 100,
    calculatedAt: new Date().toISOString(),
  };
}
