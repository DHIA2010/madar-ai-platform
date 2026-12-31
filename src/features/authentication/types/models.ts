export interface Permission {
  id: string
  code: string
  description?: string
}

export interface Role {
  id: string
  name: string
  permissions: string[]
}

export interface User {
  id: string
  email: string
  fullName: string
  avatarUrl: string | null
  emailVerified: boolean
  roles: Role[]
  permissions: string[]
  modulePermissions: string[]
  isPlatformAdmin: boolean
  // Madar staff only: their fixed role and the Madar Admin capabilities it grants.
  platformRole?: string | null
  platformPermissions?: string[]
}

export interface UpdateProfileRequest {
  fullName?: string
}

export interface AccessToken {
  token: string
  tokenType: "Bearer"
  expiresAt: string
}

export interface RefreshToken {
  token: string
  expiresAt: string
}

export interface Session {
  accessToken: AccessToken
  refreshToken: RefreshToken
  issuedAt: string
  rememberMe?: boolean
  strategy?: "storage" | "cookie"
}

export interface LoginRequest {
  email: string
  password: string
  rememberMe?: boolean
  // The portal whose sign-in page this is: an account of another portal is sent to its own.
  portal?: "one" | "booking" | "pos"
}

export interface RegisterRequest {
  fullName: string
  email: string
  password: string
  organizationName?: string
  phone?: string
  invitationToken?: string
  rememberMe?: boolean
  // The door they signed up through: Madar Business's page, or Madar Booking's own sign-up.
  product?: "business" | "booking" | "pos"
}

export interface LoginResponse {
  user: User
  session: Session
}

export interface CurrentUser {
  user: User | null
}

export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated"

export interface ForgotPasswordRequest {
  email: string
}

export interface ResetPasswordRequest {
  token: string
  password: string
  confirmPassword: string
}

export interface VerifyEmailRequest {
  token: string
}
