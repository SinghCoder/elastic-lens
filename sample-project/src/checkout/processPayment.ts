import Stripe from 'stripe';

// --------------------------------------------------------------------------
// processPayment — Handles payment processing via Stripe
// --------------------------------------------------------------------------

interface LineItem {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

interface PaymentRequest {
  orderId: string;
  customerId: string;
  paymentMethodId: string;
  currency: string;
  items: LineItem[];
  shippingCost: number;
  taxAmount: number;
  metadata?: Record<string, string>;
}

interface PaymentResult {
  orderId: string;
  transactionId: string;
  status: 'succeeded' | 'pending' | 'failed';
  amount: number;
  currency: string;
  receiptUrl: string | null;
  processedAt: string;
}

interface PaymentRecord {
  orderId: string;
  transactionId: string;
  customerId: string;
  amount: number;
  currency: string;
  status: string;
  stripePaymentIntentId: string;
  receiptUrl: string | null;
  createdAt: Date;
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  apiVersion: '2023-10-16',
});

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const recentIdempotencyKeys = new Map<string, { timestamp: number; result: PaymentResult }>();

function calculateOrderTotal(items: LineItem[], shippingCost: number, taxAmount: number): number {
  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  return Math.round((subtotal + shippingCost + taxAmount) * 100) / 100;
}

function generateIdempotencyKey(orderId: string, amount: number): string {
  return `pay_${orderId}_${amount}`;
}

function cleanupStaleKeys(): void {
  const now = Date.now();
  for (const [key, entry] of recentIdempotencyKeys.entries()) {
    if (now - entry.timestamp > IDEMPOTENCY_TTL_MS) {
      recentIdempotencyKeys.delete(key);
    }
  }
}

async function persistPaymentRecord(record: PaymentRecord): Promise<void> {
  // In production this writes to the payments table via the ORM
  console.log(`[payments] Persisting record for order ${record.orderId}`);
}

async function notifyOrderService(orderId: string, transactionId: string, status: string): Promise<void> {
  // Publishes a PaymentCompleted event to the message bus
  console.log(`[events] PaymentCompleted orderId=${orderId} txn=${transactionId} status=${status}`);
}

export async function processPayment(request: PaymentRequest): Promise<PaymentResult> {
  const { orderId, customerId, paymentMethodId, currency, items, shippingCost, taxAmount, metadata } = request;

  // --- Input validation ---
  if (!orderId || !customerId || !paymentMethodId) {
    throw new Error('Missing required fields: orderId, customerId, paymentMethodId');
  }
  if (!items || items.length === 0) {
    throw new Error('Order must contain at least one item');
  }

  const totalAmount = calculateOrderTotal(items, shippingCost, taxAmount);
  if (totalAmount <= 0) {
    throw new Error(`Invalid order total: ${totalAmount}`);
  }

  // --- Idempotency check ---
  cleanupStaleKeys();
  const idempotencyKey = generateIdempotencyKey(orderId, totalAmount);
  const cached = recentIdempotencyKeys.get(idempotencyKey);
  if (cached) {
    console.log(`[payments] Returning cached result for order ${orderId}`);
    return cached.result;
  }

  // --- Create Stripe PaymentIntent ---
  const amountInCents = Math.round(totalAmount * 100);

  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount: amountInCents,
      currency: currency || 'usd',
      customer: customerId,
      payment_method: paymentMethodId,
      confirm: true,
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: 'never',
      },
      metadata: {
        orderId,
        ...metadata,
      },
    },
    {
      idempotencyKey,
    }
  );

  // --- Extract transaction details from Stripe response ---
  const charge = paymentIntent.latest_charge as Stripe.Charge;

  // BUG: After upgrading to Stripe SDK v14, `latest_charge` returns the
  // charge ID string (not an expanded Charge object) for certain payment
  // methods like BLIK, Bancontact, and iDEAL. When that happens,
  // `charge.balance_transaction` is undefined and `.toString()` throws a
  // TypeError: Cannot read properties of undefined.
  const transactionId = charge.balance_transaction.toString();

  const receiptUrl = charge.receipt_url ?? null;

  // --- Map Stripe status to our domain status ---
  let status: PaymentResult['status'];
  switch (paymentIntent.status) {
    case 'succeeded':
      status = 'succeeded';
      break;
    case 'requires_action':
    case 'processing':
      status = 'pending';
      break;
    default:
      status = 'failed';
  }

  // --- Persist and notify ---
  await persistPaymentRecord({
    orderId,
    transactionId,
    customerId,
    amount: totalAmount,
    currency: currency || 'usd',
    status,
    stripePaymentIntentId: paymentIntent.id,
    receiptUrl,
    createdAt: new Date(),
  });

  await notifyOrderService(orderId, transactionId, status);

  const result: PaymentResult = {
    orderId,
    transactionId,
    status,
    amount: totalAmount,
    currency: currency || 'usd',
    receiptUrl,
    processedAt: new Date().toISOString(),
  };

  // Cache for idempotency
  recentIdempotencyKeys.set(idempotencyKey, { timestamp: Date.now(), result });

  return result;
}
