"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { usePathname } from "next/navigation"

import { AppError, ValidationError } from "@/lib/app-errors"
import { fileToBase64 } from "@/lib/file-to-base64"
import { ROUTES } from "@/constants/routes"

import { AppEmpty, AppLoading } from "@/components/app"

import { AuthContext } from "../state/auth.context"
import { useAuthStore } from "../state/auth.store"
import type { LoginRequest, RegisterRequest, UpdateProfileRequest } from "../types"

import { useApplicationServices } from "@/application"
import { AUTH_SESSION_STORAGE_KEY, SESSION_ENDED_EVENT } from "@/infrastructure/identity"

const ALLOWED_AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]
const MAX_AVATAR_BYTES = 3 * 1024 * 1024

// Public pages that show the same thing to everyone, signed in or not (the marketing site, the
// ad landing page, the legal pages). They are sent ready-made by the server and shown at once,
// instead of waiting behind the app's "restoring your session" placeholder for code they don't
// need -- on a phone that wait was the whole of the page's blank time.
const SESSION_FREE_PATHS = [
  ROUTES.contactSales,
  ROUTES.privacy,
  ROUTES.terms,
  ROUTES.blog,
  // A business's public booking page and a customer's own booking: opened by people who have
  // no Madar account at all.
  ROUTES.publicBookingRoot,
  ROUTES.publicBookingManageRoot,
  // Joining a loyalty programme and a member's own card: the same.
  ROUTES.publicLoyaltyJoinRoot,
  ROUTES.publicLoyaltyCardRoot,
  // A restaurant's menu, opened by its customers from a QR code.
  ROUTES.publicMenuRoot,
  // A shop's ordering page, opened by its customers from a shared link.
  ROUTES.publicShopRoot,
  // The link inside a WhatsApp message from Madar's sales team: opened by anyone.
  ROUTES.publicOutreachRoot,
]

function isSessionFreePath(pathname: string | null, marketingSite: boolean): boolean {
  if (!pathname) return false
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname
  // The home address is the marketing home page on the marketing site only. On the app it is a
  // server redirect to the dashboard, and it must stay behind the placeholder there: the load
  // balancer's health check asks for exactly this address and accepts only a normal page (200).
  // Rendering it straight through turns the answer into the redirect itself (307), which fails
  // the check and rolls the deploy back.
  if (path === ROUTES.home) return marketingSite
  return SESSION_FREE_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

function getConfigurationErrorMessage(error: unknown): string | null {
  if (!(error instanceof AppError)) {
    return null
  }

  if (error.code !== "configuration_error" && error.code !== "repository_configuration_error") {
    return null
  }

  return error.message || "Runtime configuration is invalid."
}

export function AuthProvider({
  children,
  marketingSite = false,
}: {
  children: React.ReactNode
  // True on the public marketing site (madar.my), as the server sees the request's host.
  marketingSite?: boolean
}) {
  const sessionFree = isSessionFreePath(usePathname(), marketingSite)
  const { authenticationApplicationService } = useApplicationServices()
  const [configurationError, setConfigurationError] = useState<string | null>(null)
  // Tracks only the one-time initial session check on app boot -- distinct from authStatus,
  // which also flips to "loading" on every later login()/register() call. Gating the
  // full-page loading screen on authStatus alone (as this used to) meant every login/register
  // attempt unmounted the entire app (including the form's own local error state) while the
  // request was in flight, silently discarding whatever error message a failed attempt set
  // right before the remount. hasRestoredOnce keeps that full-page gate scoped to app boot only.
  const [hasRestoredOnce, setHasRestoredOnce] = useState(false)

  const user = useAuthStore((state) => state.user)
  const session = useAuthStore((state) => state.session)
  const authStatus = useAuthStore((state) => state.status)
  const setSession = useAuthStore((state) => state.setSession)
  const setStatus = useAuthStore((state) => state.setStatus)
  const setUser = useAuthStore((state) => state.setUser)
  const authenticate = useAuthStore((state) => state.authenticate)
  const clear = useAuthStore((state) => state.clear)

  useEffect(() => {
    let cancelled = false

    setStatus("loading")

    void authenticationApplicationService
      .restoreSession()
      .then((restoredSession) => {
        if (cancelled) {
          return
        }

        if (!restoredSession) {
          setStatus("unauthenticated")
          return
        }

        setConfigurationError(null)
        setSession(restoredSession.session)
        authenticate(restoredSession.user, restoredSession.session)
      })
      .catch((error) => {
        if (!cancelled) {
          const message = getConfigurationErrorMessage(error)
          if (message) {
            setConfigurationError(message)
            setStatus("unauthenticated")
            return
          }

          clear()
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHasRestoredOnce(true)
        }
      })

    return () => {
      cancelled = true
    }
  }, [authenticate, authenticationApplicationService, clear, setSession, setStatus])

  const login = useCallback(
    async (payload: LoginRequest) => {
      setStatus("loading")
      setConfigurationError(null)

      try {
        const result = await authenticationApplicationService.login(payload)
        authenticate(result.user, result.session)
      } catch (error) {
        const message = getConfigurationErrorMessage(error)
        if (message) {
          setConfigurationError(message)
        }
        setStatus("unauthenticated")
        throw error
      }
    },
    [authenticate, authenticationApplicationService, setStatus]
  )

  const register = useCallback(
    async (payload: RegisterRequest) => {
      setStatus("loading")
      setConfigurationError(null)

      try {
        const result = await authenticationApplicationService.register(payload)
        authenticate(result.user, result.session)
      } catch (error) {
        const message = getConfigurationErrorMessage(error)
        if (message) {
          setConfigurationError(message)
        }
        setStatus("unauthenticated")
        throw error
      }
    },
    [authenticate, authenticationApplicationService, setStatus]
  )

  const logout = useCallback(async () => {
    try {
      await authenticationApplicationService.logout(session)
    } finally {
      clear()
      setStatus("unauthenticated")
    }
  }, [authenticationApplicationService, clear, session, setStatus])

  const updateProfile = useCallback(
    async (payload: UpdateProfileRequest) => {
      const updated = await authenticationApplicationService.updateProfile(payload)
      if (user) {
        setUser({ ...user, fullName: updated.fullName })
      }
    },
    [authenticationApplicationService, setUser, user]
  )

  const uploadAvatar = useCallback(
    async (file: File) => {
      if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
        throw new ValidationError({
          code: "avatar_invalid_type",
          message: "اختر صورة بصيغة PNG أو JPEG أو WEBP أو GIF.",
        })
      }
      if (file.size > MAX_AVATAR_BYTES) {
        throw new ValidationError({
          code: "avatar_too_large",
          message: "حجم الصورة يجب ألا يتجاوز 3 ميغابايت.",
        })
      }

      const dataBase64 = await fileToBase64(file)
      const updated = await authenticationApplicationService.uploadAvatar({
        contentType: file.type,
        dataBase64,
      })
      if (user) {
        setUser({ ...user, avatarUrl: updated.avatarUrl })
      }
    },
    [authenticationApplicationService, setUser, user]
  )

  const removeAvatar = useCallback(async () => {
    const updated = await authenticationApplicationService.removeAvatar()
    if (user) {
      setUser({ ...user, avatarUrl: updated.avatarUrl })
    }
  }, [authenticationApplicationService, setUser, user])

  // The backend revokes every other active session on a successful change (see
  // identity-platform's changePassword command handler) and there's no exclusion of the
  // current one -- callers should treat a successful call as "the current session may now be
  // stale" and redirect to login themselves, this just performs the change.
  const changePassword = useCallback(
    async (payload: { currentPassword: string; newPassword: string }) => {
      await authenticationApplicationService.changePassword(payload)
    },
    [authenticationApplicationService]
  )

  const value = useMemo(
    () => ({
      currentUser: user,
      authStatus,
      login,
      register,
      logout,
      updateProfile,
      uploadAvatar,
      removeAvatar,
      changePassword,
    }),
    [
      authStatus,
      login,
      register,
      logout,
      updateProfile,
      uploadAvatar,
      removeAvatar,
      changePassword,
      user,
    ]
  )

  // The session can end while the app is open: the server refuses to renew it, or the person
  // signs out in another tab. Either way this tab stops being signed in too, which is what sends
  // it to the sign-in page (ProtectedRoute) instead of leaving every request failing.
  useEffect(() => {
    const onSessionEnded = () => clear()
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_SESSION_STORAGE_KEY && event.newValue === null) clear()
    }
    window.addEventListener(SESSION_ENDED_EVENT, onSessionEnded)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(SESSION_ENDED_EVENT, onSessionEnded)
      window.removeEventListener("storage", onStorage)
    }
  }, [clear])

  if (!hasRestoredOnce && !sessionFree) {
    return <AppLoading variant="page" />
  }

  if (authStatus === "authenticated" && !user) {
    return (
      <AppEmpty title="تعذّر استعادة جلستك" description="يرجى تسجيل الدخول مرة أخرى للمتابعة." />
    )
  }

  if (configurationError) {
    return <AppEmpty title="خطأ في الإعدادات" description={configurationError} />
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
