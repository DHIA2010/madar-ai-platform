import type {
  AccountActivatedEmail,
  BusinessMessageEmail,
  EmailGateway,
  RenewalReminderEmail,
  SalesLeadEmail,
  StoreWelcomeEmail,
} from "../../application/ports"
import { accountActivatedSubject, accountActivatedText } from "./account-activated-copy"
import { salesLeadHeading, salesLeadRows, salesLeadSubject, salesLeadText } from "./sales-lead-copy"
import { storeWelcomeSubject, storeWelcomeText } from "./store-welcome-copy"
import type { IdentityPlatformConfig } from "../../configuration"
import { isPortalProduct, PORTAL_BRAND, type PortalProduct } from "../../portals"

const BRAND_COLOR = "#7C3AED"
// Madar Business: its green button on its dark header.
const BUSINESS_COLOR = "#059669"
const BUSINESS_HEADER = "#070b12"

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function renderLayout(input: {
  preheader: string
  heading: string
  bodyHtml: string
  ctaLabel?: string
  ctaUrl?: string
  // Madar Business's own customers: its name and colour, not Madar One's.
  business?: boolean
  // Madar Booking's own customers (the Booking portal): its name.
  booking?: boolean
  // Another portal's own customers (Madar POS): its name on Madar's own look.
  brand?: string
}) {
  const color = input.business ? BUSINESS_COLOR : BRAND_COLOR
  const cta =
    input.ctaLabel && input.ctaUrl
      ? `<tr><td style="padding:28px 0 4px;">
           <a href="${input.ctaUrl}" style="background:${color};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 24px;border-radius:8px;display:inline-block;">${escapeHtml(input.ctaLabel)}</a>
         </td></tr>`
      : ""

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <span style="display:none;font-size:1px;color:#f4f4f7;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(input.preheader)}</span>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;max-width:480px;width:100%;">
            <tr>
              <td style="background:${input.business ? BUSINESS_HEADER : BRAND_COLOR};padding:20px 32px;">
                <span style="color:#ffffff;font-size:16px;font-weight:700;letter-spacing:0.02em;">${input.business ? "MADAR BUSINESS" : input.booking ? "MADAR BOOKING" : (input.brand ?? "MADAR").toUpperCase()}</span>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr><td style="font-size:19px;font-weight:700;color:#111827;padding-bottom:12px;">${escapeHtml(input.heading)}</td></tr>
                  <tr><td style="font-size:14px;line-height:22px;color:#4b5563;">${input.bodyHtml}</td></tr>
                  ${cta}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px;background:#fafafa;border-top:1px solid #eee;">
                <span style="font-size:12px;color:#9ca3af;">${input.business ? "Madar Business" : "Madar One &mdash; Madar Business Solutions"}</span>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

function renewalReminderCopy(input: RenewalReminderEmail) {
  const endsOn = new Date(input.endsAt).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", {
    year: "numeric",
    month: "long",
    day: "numeric",
  })
  const subject =
    input.kind === "trial"
      ? `تنتهي تجربتك المجانية لـ ${input.applicationLabel} قريباً`
      : `اقترب موعد تجديد اشتراك ${input.applicationLabel}`
  const line =
    input.kind === "trial"
      ? `تنتهي التجربة المجانية لـ ${input.applicationLabel} في ${input.organizationName} بتاريخ ${endsOn}. اشترك الآن للاستمرار دون انقطاع.`
      : `ينتهي اشتراك ${input.applicationLabel} في ${input.organizationName} بتاريخ ${endsOn}. جدّد الآن للاستمرار دون انقطاع.`
  return { subject, line }
}

export class ResendEmailGateway implements EmailGateway {
  constructor(private readonly config: IdentityPlatformConfig) {}

  private get from() {
    const email = this.config.resendFromEmail ?? this.config.emailFrom
    const name = this.config.resendFromName
    return name ? `${name} <${email}>` : email
  }

  private async send(input: { to: string; subject: string; html: string; text: string }) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.from,
        to: [input.to],
        reply_to: this.config.resendReplyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
    })
    if (!response.ok) {
      const body = await response.text().catch(() => "")
      throw new Error(`Resend email send failed (${response.status}): ${body}`)
    }
  }

  async sendVerificationEmail(input: {
    email: string
    token: string
    product?: "business" | PortalProduct
  }) {
    const business = input.product === "business"
    const booking = input.product === "booking"
    const portal = isPortalProduct(input.product) ? input.product : null
    // The link carries the product, so the page it opens wears the same brand.
    const url =
      `${this.config.appUrl.replace(/\/$/, "")}/auth/basic/verify-email?token=${encodeURIComponent(input.token)}` +
      (business ? "&product=business" : portal ? `&product=${portal}` : "")
    const account = business ? "Madar Business" : portal ? PORTAL_BRAND[portal] : "MADAR"
    await this.send({
      to: input.email,
      subject: "Verify your email",
      text: `Verify your email by visiting: ${url}`,
      html: renderLayout({
        business,
        booking,
        brand: account,
        preheader: `Confirm your email address to finish setting up your ${account} account.`,
        heading: "Verify your email",
        bodyHtml: `Confirm this is your email address to finish setting up your ${account} account.`,
        ctaLabel: "Verify email",
        ctaUrl: url,
      }),
    })
  }

  async sendPasswordResetEmail(input: { email: string; token: string; product?: PortalProduct }) {
    const booking = input.product === "booking"
    const portal = input.product ?? null
    const madar = portal ? PORTAL_BRAND[portal] : "MADAR"
    const url =
      `${this.config.appUrl.replace(/\/$/, "")}/auth/basic/reset-password?token=${encodeURIComponent(input.token)}` +
      (portal ? `&product=${portal}` : "")
    await this.send({
      to: input.email,
      subject: "Reset your password",
      text: `Reset your password by visiting: ${url}`,
      html: renderLayout({
        booking,
        brand: madar,
        preheader: `Reset your ${madar} password.`,
        heading: "Reset your password",
        bodyHtml:
          "We received a request to reset your password. If this wasn't you, you can safely ignore this email.",
        ctaLabel: "Reset password",
        ctaUrl: url,
      }),
    })
  }

  async sendInvitationEmail(input: {
    email: string
    token: string
    organizationId: string
    workspaceId?: string
    organizationName?: string
    workspaceName?: string
    fullName?: string
    product?: PortalProduct
  }) {
    const booking = input.product === "booking"
    const portal = input.product ?? null
    const madar = portal ? PORTAL_BRAND[portal] : "MADAR"
    const url =
      `${this.config.appUrl.replace(/\/$/, "")}/auth/basic/register?invitation=${encodeURIComponent(input.token)}&email=${encodeURIComponent(input.email)}` +
      (input.fullName ? `&fullName=${encodeURIComponent(input.fullName)}` : "") +
      (portal ? `&product=${portal}` : "")
    const orgLabel = input.organizationName ?? `a ${madar} organization`
    const scope = input.workspaceName
      ? ` &mdash; workspace <strong>${escapeHtml(input.workspaceName)}</strong>`
      : ""
    const greeting = input.fullName ? `Hi ${escapeHtml(input.fullName)}, y` : "Y"
    await this.send({
      to: input.email,
      subject: `You've been invited to join ${input.organizationName ?? madar}`,
      text: `${input.fullName ? `Hi ${input.fullName}, y` : "Y"}ou've been invited to join ${orgLabel}${input.workspaceName ? ` (workspace: ${input.workspaceName})` : ""} on ${madar}. Accept your invitation: ${url}`,
      html: renderLayout({
        booking,
        brand: madar,
        preheader: `You've been invited to join ${orgLabel} on ${madar}.`,
        heading: "You've been invited",
        bodyHtml: `${greeting}ou've been invited to join <strong>${escapeHtml(orgLabel)}</strong>${scope} on ${madar}. Sign in (or create an account with this email address) to accept.`,
        ctaLabel: "Accept invitation",
        ctaUrl: url,
      }),
    })
  }

  async sendZidWelcomeEmail(input: {
    email: string
    password: string
    loginUrl: string
    storeName: string
  }) {
    await this.send({
      to: input.email,
      subject: `Your MADAR account for ${input.storeName} is ready`,
      text: `Your MADAR account for ${input.storeName} is ready. Email: ${input.email} / Temporary password: ${input.password}. Sign in: ${input.loginUrl}. You can change this password anytime from Settings.`,
      html: renderLayout({
        preheader: `Your MADAR account for ${input.storeName} is ready.`,
        heading: "Your MADAR account is ready",
        bodyHtml: `We connected <strong>${escapeHtml(input.storeName)}</strong> and created your MADAR account.<br><br>
          Email: <strong>${escapeHtml(input.email)}</strong><br>
          Temporary password: <strong>${escapeHtml(input.password)}</strong><br><br>
          You can change this password anytime from Settings once you're signed in.`,
        ctaLabel: "Sign in to MADAR",
        ctaUrl: input.loginUrl,
      }),
    })
  }

  async sendStoreWelcomeEmail(input: StoreWelcomeEmail) {
    const store = escapeHtml(input.storeName)
    const platform = escapeHtml(input.platformName)
    const credentials = input.password
      ? `البريد الإلكتروني: <strong dir="ltr">${escapeHtml(input.email)}</strong><br>
          كلمة المرور: <strong dir="ltr">${escapeHtml(input.password)}</strong><br>
          رابط مدار: <a href="${escapeHtml(input.loginUrl)}" dir="ltr">${escapeHtml(input.loginUrl)}</a><br><br>
          يمكنك تغيير كلمة المرور في أي وقت من الإعدادات بعد تسجيل الدخول.`
      : `تمت إضافة المتجر إلى حسابك الحالي في مدار (<strong dir="ltr">${escapeHtml(input.email)}</strong>) -- سجّل الدخول بكلمة المرور التي تستخدمها عادةً.`
    await this.send({
      to: input.email,
      subject: storeWelcomeSubject(input),
      text: storeWelcomeText(input),
      html: renderLayout({
        preheader: storeWelcomeSubject(input),
        heading: "أهلاً بك في مدار",
        bodyHtml: `<div dir="rtl" style="text-align:right;">
          تم ربط متجرك <strong>${store}</strong> على ${platform} بمدار وتفعيل تطبيق المتاجر الإلكترونية، وستبدأ مزامنة المنتجات والطلبات والعملاء تلقائياً.<br><br>
          ${credentials}
        </div>`,
        ctaLabel: "الدخول إلى مدار",
        ctaUrl: input.signInUrl ?? input.loginUrl,
      }),
    })
  }

  async sendRenewalReminderEmail(input: RenewalReminderEmail) {
    const { subject, line } = renewalReminderCopy(input)
    await this.send({
      to: input.email,
      subject,
      text: `${line}\n${input.renewUrl}`,
      html: renderLayout({
        preheader: subject,
        heading: subject,
        bodyHtml: `<div dir="rtl" style="text-align:right;">${escapeHtml(line)}</div>`,
        ctaLabel: input.kind === "trial" ? "اشترك الآن" : "جدّد الاشتراك",
        ctaUrl: input.renewUrl,
      }),
    })
  }

  async sendSalesLeadEmail(input: SalesLeadEmail) {
    const rows = salesLeadRows(input)
    await this.send({
      to: input.to,
      subject: salesLeadSubject(input),
      text: salesLeadText(input),
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;color:#111827">
  <p style="font-size:17px;font-weight:700">${salesLeadHeading(input)}</p>
  <table cellpadding="8" style="border-collapse:collapse">
    ${rows
      .map(
        ([label, value]) =>
          `<tr><td style="color:#6b7280">${label}</td><td style="font-weight:700">${escapeHtml(value)}</td></tr>`
      )
      .join("")}
  </table>
  <p style="color:#6b7280;font-size:13px">${input.leadKind === "signup" ? "من تطبيق مدار" : "من موقع madar.my"} — ${escapeHtml(input.submittedAt)}</p>
</div>`,
    })
  }

  // A company's own message to its own customer: the company's name as the sender's name, its
  // address for the answer, and a plain page with nothing of Madar's on it.
  async sendBusinessMessageEmail(input: BusinessMessageEmail) {
    const address = this.config.resendFromEmail ?? this.config.emailFrom
    const name = input.fromName.replace(/[<>"\r\n]/g, " ").trim()
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: name ? `${name} <${address}>` : address,
        to: [input.to],
        reply_to: input.replyTo ?? this.config.resendReplyTo,
        subject: input.subject,
        text: input.text,
        html: `<div dir="rtl" style="text-align:right;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:26px;color:#111827">${escapeHtml(input.text).replace(/\n/g, "<br>")}</div>`,
      }),
    })
    if (!response.ok) {
      const body = await response.text().catch(() => "")
      throw new Error(`Resend email send failed (${response.status}): ${body}`)
    }
  }

  async sendAccountActivatedEmail(input: AccountActivatedEmail) {
    const apps = input.applications.length
      ? `<p style="margin:0 0 12px">التطبيقات المفعّلة: <strong>${escapeHtml(input.applications.join("، "))}</strong></p>`
      : ""
    const body = input.newAccount
      ? `تم إنشاء حساب <strong>${escapeHtml(input.companyName)}</strong> في مدار وتفعيل اشتراكك.<br><br>${apps}بريد الدخول: <strong>${escapeHtml(input.email)}</strong><br>اضغط الزر لتعيين كلمة المرور والدخول إلى حسابك. الرابط صالح لمدة 7 أيام.`
      : `تم تفعيل اشتراكك في مدار لـ <strong>${escapeHtml(input.companyName)}</strong>.<br><br>${apps}`
    await this.send({
      to: input.email,
      subject: accountActivatedSubject(input),
      text: accountActivatedText(input),
      html: renderLayout({
        preheader: accountActivatedSubject(input),
        heading: `مرحبًا ${input.fullName}`,
        bodyHtml: `<div dir="rtl" style="text-align:right">${body}</div>`,
        ctaLabel: input.newAccount ? "تعيين كلمة المرور والدخول" : "الدخول إلى مدار",
        ctaUrl: input.actionUrl,
      }),
    })
  }
}
