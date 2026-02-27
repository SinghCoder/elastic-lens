// --------------------------------------------------------------------------
// updateProfile — Updates a user's profile fields
// --------------------------------------------------------------------------

interface ProfileUpdateRequest {
  firstName?: string;
  lastName?: string;
  phone?: string;
  shippingAddress?: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
}

interface ProfileUpdateResult {
  userId: string;
  updatedFields: string[];
  updatedAt: string;
}

const PHONE_REGEX = /^\+?[1-9]\d{6,14}$/;
const NAME_MAX_LENGTH = 100;
const SUPPORTED_COUNTRIES = new Set(['US', 'CA', 'GB', 'DE', 'FR', 'AU', 'JP']);

function validateProfileFields(updates: ProfileUpdateRequest): string[] {
  const errors: string[] = [];

  if (updates.firstName !== undefined) {
    if (updates.firstName.trim().length === 0) {
      errors.push('First name cannot be empty');
    } else if (updates.firstName.length > NAME_MAX_LENGTH) {
      errors.push(`First name exceeds ${NAME_MAX_LENGTH} characters`);
    }
  }

  if (updates.lastName !== undefined) {
    if (updates.lastName.trim().length === 0) {
      errors.push('Last name cannot be empty');
    } else if (updates.lastName.length > NAME_MAX_LENGTH) {
      errors.push(`Last name exceeds ${NAME_MAX_LENGTH} characters`);
    }
  }

  if (updates.phone !== undefined && !PHONE_REGEX.test(updates.phone)) {
    errors.push('Phone number must be in E.164 format (e.g., +14155551234)');
  }

  if (updates.shippingAddress) {
    const addr = updates.shippingAddress;
    if (!addr.line1 || addr.line1.trim().length === 0) {
      errors.push('Shipping address line 1 is required');
    }
    if (!addr.city || addr.city.trim().length === 0) {
      errors.push('Shipping city is required');
    }
    if (!addr.postalCode || addr.postalCode.trim().length === 0) {
      errors.push('Shipping postal code is required');
    }
    if (!addr.country || !SUPPORTED_COUNTRIES.has(addr.country)) {
      errors.push(`Shipping country must be one of: ${[...SUPPORTED_COUNTRIES].join(', ')}`);
    }
  }

  return errors;
}

async function persistProfileUpdate(userId: string, updates: ProfileUpdateRequest): Promise<string[]> {
  // In production this writes to the users table via the ORM
  console.log(`[users] Updating profile for ${userId}`);
  return Object.keys(updates).filter((key) => (updates as any)[key] !== undefined);
}

export async function updateProfile(userId: string, updates: ProfileUpdateRequest): Promise<ProfileUpdateResult> {
  if (!userId || userId.trim().length === 0) {
    throw new Error('User ID is required');
  }

  if (!updates || Object.keys(updates).length === 0) {
    throw new Error('At least one field must be provided for update');
  }

  const validationErrors = validateProfileFields(updates);
  if (validationErrors.length > 0) {
    throw new Error(`Validation failed: ${validationErrors.join('; ')}`);
  }

  const updatedFields = await persistProfileUpdate(userId, updates);

  return {
    userId,
    updatedFields,
    updatedAt: new Date().toISOString(),
  };
}
