export interface AuthUserDto {
  id: string
  email: string
  fullName: string
  avatarUrl: string | null
  emailVerified: boolean
  roles: Array<{
    id: string
    name: string
    permissions: string[]
  }>
  permissions: string[]
  modulePermissions: string[]
  // Madar's own staff (see platformAdminEmails backend config) -- gates the internal Madar Admin
  // console, unrelated to any organization's own permission taxonomy above.
  isPlatformAdmin: boolean
  // Madar staff only: their fixed role and the Madar Admin capabilities it grants.
  platformRole?: string | null
  platformPermissions?: string[]
}

export interface UpdateProfileRequestDto {
  fullName?: string
}

export interface UploadAvatarRequestDto {
  contentType: string
  dataBase64: string
}

export interface ChangePasswordRequestDto {
  currentPassword: string
  newPassword: string
}

export interface AuthSessionDto {
  accessToken: {
    token: string
    tokenType: "Bearer"
    expiresAt: string
  }
  refreshToken: {
    token: string
    expiresAt: string
  }
  issuedAt: string
  rememberMe?: boolean
  strategy?: "storage" | "cookie"
}

export interface LoginRequestDto {
  email: string
  password: string
  rememberMe?: boolean
  // The portal whose sign-in page this is: an account of another portal is sent to its own.
  portal?: "one" | "booking" | "pos"
}

export interface RegisterRequestDto {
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

export interface ForgotPasswordRequestDto {
  email: string
}

export interface ResetPasswordRequestDto {
  token: string
  password: string
  confirmPassword: string
}

export interface VerifyEmailRequestDto {
  token: string
}

export interface AcceptInvitationResponseDto {
  success: boolean
  membershipId?: string
}

export interface ClaimZidMarketplaceInstallResponseDto {
  connectionId: string
  status: string
  // Where to send the merchant next so they continue straight through Zid's required activation
  // journey instead of landing on a generic page -- the same "connection successful" URL a direct
  // Zid connect already redirects to (see ZidOAuthService.buildSuccessRedirect).
  redirectUrl: string
}

export interface ZidMarketplaceInstallSummaryDto {
  storeName: string
  currency: string | null
  status: string
}

export interface LoginResponseDto {
  user: AuthUserDto
  session: AuthSessionDto
}

export interface ConsumeZidAutoLoginResponseDto extends LoginResponseDto {
  // Where to send the merchant next, same as ClaimZidMarketplaceInstallResponseDto's redirectUrl
  // -- the "connection successful" screen, since this handoff already attached the connection.
  redirectUrl: string
}

export interface CurrentUserDto {
  user: AuthUserDto | null
}

export interface RefreshSessionRequestDto {
  refreshToken: string
}

export interface AuthenticationRepository {
  login(payload: LoginRequestDto): Promise<LoginResponseDto>
  register(payload: RegisterRequestDto): Promise<LoginResponseDto>
  logout(session: AuthSessionDto | null): Promise<void>
  currentUser(session: AuthSessionDto | null): Promise<CurrentUserDto>
  refreshSession(payload: RefreshSessionRequestDto): Promise<AuthSessionDto>
  forgotPassword(payload: ForgotPasswordRequestDto): Promise<void>
  resetPassword(payload: ResetPasswordRequestDto): Promise<void>
  verifyEmail(payload: VerifyEmailRequestDto): Promise<void>
  acceptInvitation(token: string): Promise<AcceptInvitationResponseDto>
  claimZidMarketplaceInstall(claimToken: string): Promise<ClaimZidMarketplaceInstallResponseDto>
  getZidMarketplaceInstallSummary(claimToken: string): Promise<ZidMarketplaceInstallSummaryDto>
  consumeZidAutoLogin(handoffToken: string): Promise<ConsumeZidAutoLoginResponseDto>
  // An e-mailed one-click sign-in link (e.g. a Salla App Store welcome) -- same response shape.
  consumeLoginLink(token: string): Promise<ConsumeZidAutoLoginResponseDto>
  updateProfile(payload: UpdateProfileRequestDto): Promise<AuthUserDto>
  uploadAvatar(payload: UploadAvatarRequestDto): Promise<AuthUserDto>
  removeAvatar(): Promise<AuthUserDto>
  changePassword(payload: ChangePasswordRequestDto): Promise<void>
}

export type AuthGateway = AuthenticationRepository
export type AuthenticationGateway = AuthenticationRepository

export interface SessionStoragePort {
  persist(session: AuthSessionDto): void
  restore(): AuthSessionDto | null
  clear(): void
  isExpired(session: AuthSessionDto | null): boolean
  isAccessTokenExpired(session: AuthSessionDto | null): boolean
  isRefreshTokenExpired(session: AuthSessionDto | null): boolean
  // A local mirror of the last successfully-fetched user profile, written on every real
  // GetCurrentUserQuery success and read back only when that same call fails for a network
  // reason (not a real auth rejection) during session restore -- see RestoreSessionUseCase.
  // Without this, the POS offline-mode service worker could serve the cached app shell with no
  // network at all, but the app would still force a logout on boot (every reload re-verifies the
  // session over the network with nothing to fall back to).
  persistUser(user: AuthUserDto): void
  restoreUser(): AuthUserDto | null
}

export type SessionStorageGateway = SessionStoragePort

export interface AuthSessionViewModel {
  user: AuthUserDto
  session: AuthSessionDto
}
