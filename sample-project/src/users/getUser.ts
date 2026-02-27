// --------------------------------------------------------------------------
// getUser — Retrieves a user by ID from the user store
// --------------------------------------------------------------------------

interface Address {
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

interface UserProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  shippingAddress?: Address;
  billingAddress?: Address;
  loyaltyTier: 'bronze' | 'silver' | 'gold' | 'platinum';
  createdAt: string;
  lastLoginAt: string | null;
}

const USER_CACHE_TTL_MS = 60_000; // 1 minute
const userCache = new Map<string, { user: UserProfile; cachedAt: number }>();

async function fetchUserFromDatabase(userId: string): Promise<UserProfile | null> {
  // In production this queries the users table via the ORM
  console.log(`[users] Fetching user ${userId} from database`);

  // Simulated DB lookup — in the real app this is a Postgres query
  return null;
}

export async function getUser(userId: string): Promise<UserProfile> {
  if (!userId || userId.trim().length === 0) {
    throw new Error('User ID is required');
  }

  // Check cache first
  const cached = userCache.get(userId);
  if (cached && Date.now() - cached.cachedAt < USER_CACHE_TTL_MS) {
    return cached.user;
  }

  const user = await fetchUserFromDatabase(userId);

  if (!user) {
    throw new Error(`User not found: ${userId}`);
  }

  // Populate cache
  userCache.set(userId, { user, cachedAt: Date.now() });

  return user;
}
