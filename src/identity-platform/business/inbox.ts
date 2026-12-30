import { createHash, randomInt, randomUUID } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"
import type { AiAllowance, AiTokens } from "./ai-usage"

// The AI answers in the inbox with a Madar Business package that has it, or with the WhatsApp
// app's AI package in Madar One.
const aiInPlan = (plan: { businessAi: boolean; whatsappAi?: boolean }) =>
  plan.businessAi || plan.whatsappAi === true
import type { GraphAuth } from "../whatsapp/cloud-api"
import {
  downloadMedia,
  sendDirectMessage,
  sendMediaMessage,
  uploadMedia,
} from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"
import {
  CUSTOMER_DATA_KINDS,
  type CustomerContext,
  type CustomerDataKind,
  customerDataKinds,
} from "./customer-data"
import type { SocialChannel, SocialContext } from "./social"
import { phoneKey } from "./sources"

// Madar Business: the conversations inbox. A person writes to the company's own WhatsApp
// number; the message lands here, the person becomes a potential customer, and -- when the
// company turned it on -- an AI answers from what the company wrote about itself. It hands over
// to a person when it does not know, when the person asks for one, or when the question is one
// it must not answer (a diagnosis, a legal or financial opinion).
//
// WhatsApp lets a business answer freely for 24 hours after the person's last message; an
// answer here is always inside that window, because it is an answer.

const WINDOW_MS = 24 * 60 * 60_000
// What the AI is shown of the conversation.
const HISTORY = 24
// A conversation the AI keeps answering without end (another bot on the other side) stops here.
const AI_REPLIES_A_DAY = 40
// A customer waiting for a person is told so again no sooner than this.
const WAITING_QUIET_MS = 10 * 60_000
// Proving a number: how long a code lasts, how many tries it gets, how many go out to one
// conversation in a day, how long after the AI asked a written number still counts as the
// answer, and how long a proven number stays the conversation's.
const CODE_MS = 10 * 60_000
const CODE_TRIES = 3
const CODES_A_DAY = 3
const ASKED_MS = 30 * 60_000
const PROVEN_MS = 30 * 24 * 60 * 60_000
const asciiDigits = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
const codeHash = (conversationId: string, code: string) =>
  createHash("sha256").update(`${conversationId}:${code}`).digest("hex")

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_NOT_FOUND", "Not found.", 404)
const iso = (value: unknown) =>
  value ? new Date(value as string | Date).toISOString() : (null as string | null)

type Row = Record<string, unknown>

export const ASSISTANT_TONES = ["friendly", "formal"] as const
export type AssistantTone = (typeof ASSISTANT_TONES)[number]
// Tests of the assistant a company may run in a day from its settings page.
const TESTS_A_DAY = 60

export const inboxSettingsSchema = z.object({
  enabled: z.boolean(),
  businessInfo: z.string().trim().max(12_000),
  instructions: z.string().trim().max(3_000),
  // What the AI may read of the customer's own record (nothing unless the company says so).
  dataKinds: z.array(z.enum(CUSTOMER_DATA_KINDS)).max(10).default([]),
  // A customer writing from another number proves theirs with a code sent to it.
  verifyOtherNumber: z.boolean().default(false),
  // The name the assistant gives when asked who it is ("" keeps "the assistant of <company>").
  assistantName: z.string().trim().max(60).default(""),
  // How it speaks.
  tone: z.enum(ASSISTANT_TONES).default("friendly"),
  // It helps a customer who wants to buy (the fitting product, its price and link) instead of
  // handing them to a person.
  sells: z.boolean().default(true),
})
// A test of the assistant from its settings page: the conversation so far, the last line the
// customer's.
export const assistantTestSchema = z.object({
  messages: z
    .array(
      z.object({
        from: z.enum(["customer", "company"]),
        text: z.string().trim().min(1).max(2_000),
      })
    )
    .min(1)
    .max(30),
})
export const inboxReplySchema = z.object({ text: z.string().trim().min(1).max(3_500) })
export const inboxAiSchema = z.object({ on: z.boolean() })
export const inboxSocialChooseSchema = z.object({ pageId: z.string().trim().min(1).max(64) })
// A picture or a file the team sends: its bytes as base64.
export const inboxAttachSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(3).max(120),
  data: z.string().min(1).max(22_500_000),
  caption: z.string().trim().max(1_000).optional(),
})

type MediaKind = "image" | "document" | "video" | "audio"
// What the team may send, and how big (WhatsApp's own limits, kept under).
const SENDABLE: Record<string, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5_000_000 },
  "image/png": { kind: "image", maxBytes: 5_000_000 },
  "application/pdf": { kind: "document", maxBytes: 16_000_000 },
  "application/msword": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "application/vnd.ms-excel": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "application/vnd.ms-powerpoint": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "text/plain": { kind: "document", maxBytes: 16_000_000 },
  "video/mp4": { kind: "video", maxBytes: 16_000_000 },
}
// What a message that is a file reads as in the list of conversations.
const KIND_WORD: Record<MediaKind, string> = {
  image: "صورة",
  document: "ملف",
  video: "فيديو",
  audio: "مقطع صوتي",
}
// What is shown in the page; larger than this is not read into memory.
const MAX_SHOWN_BYTES = 20_000_000

// ---- the AI, behind an interface so tests can stand in for it ----

export interface ReplyRequest {
  companyName: string
  businessInfo: string
  instructions: string
  customerName: string | null
  // Oldest first.
  history: Array<{ from: "customer" | "company"; text: string }>
  // The customer was already told a person will answer. The AI still answers what the company
  // wrote the answer to, and says nothing more about the rest.
  waitingForPerson?: boolean
  // ...and was told so in the last few minutes: what the AI cannot answer gets no word at all.
  // Longer ago than that, one short line, so the customer is not left writing into silence.
  waitingToldLately?: boolean
  // Where the conversation is: واتساب, ماسنجر, إنستغرام.
  channelName?: string
  // What the company's records say about this one customer (the kinds the company allowed).
  customerData?: string
  // ask: nothing is known of the number they write from, and theirs can be proven by a code.
  // code: a code was sent to their registered number and is awaited here.
  identity?: "known" | "ask" | "code" | "none"
  // The company's data sources the AI may ask (business/data-sources.ts): it names one and
  // the values, and is asked again with what came back.
  lookups?: Array<{
    name: string
    purpose: string
    inputs: Array<{ key: string; label: string; optional?: boolean }>
  }>
  // What a data source answered just now, for the reply to be written from.
  lookupResult?: {
    name: string
    outcome: "found" | "not_found" | "failed"
    fields: Array<{ key: string; value: string }>
  }
  // The conversation is inside a flow the company drew: what the flow gathered, and what the
  // company wants said at this step.
  flowBrief?: { facts: string; instruction: string | null }
  // The numbered passages of the company's sources that bear on the question
  // (business/knowledge.ts).
  knowledge?: string
  assistantName?: string
  tone?: AssistantTone
  sells?: boolean
}
export interface WrittenReply {
  reply: string
  // The AI steps back: a person should take this conversation.
  handoff: boolean
  // The AI asked for the mobile number the customer is registered with.
  askedNumber?: boolean
  // The AI wants one of the data sources asked before it answers.
  lookup?: { name: string; values: Record<string, string> } | null
  // What writing it cost, in tokens (business/ai-usage.ts keeps it).
  usage?: AiTokens | null
  // The numbers of the knowledge passages the answer came from.
  usedSections?: number[]
  // The customer's question, in a line, when the AI handed it over because nothing it knows
  // answers it ("" otherwise).
  unanswered?: string
}
export interface ReplyWriter {
  write(request: ReplyRequest): Promise<WrittenReply>
}

const replySchema = z.object({
  reply: z.string(),
  handoff: z.boolean(),
  askedNumber: z.boolean(),
  // The data source to ask before answering ("" when none), and the values it needs.
  lookupName: z.string(),
  lookupValues: z.array(z.object({ key: z.string(), value: z.string() })),
  usedSections: z.array(z.number()),
  unanswered: z.string(),
})

export class ClaudeReplyWriter implements ReplyWriter {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async write(request: ReplyRequest): Promise<WrittenReply> {
    const system = `أنت موظف خدمة العملاء لدى «${request.companyName}»، ترد على رسائل العملاء في ${request.channelName ?? "واتساب"}.

ما تعرفه عن المنشأة (هذا مصدرك الوحيد للمعلومات):
${request.businessInfo || (request.knowledge ? "" : "لم تكتب المنشأة معلوماتها بعد.")}
${
  request.knowledge
    ? `
مقاطع من مصادر المنشأة (موقعها، ملفاتها، ملاحظاتها، وأسئلة أجابت عنها بنفسها)، كل مقطع برقمه:
${request.knowledge}

قواعد المقاطع:
- هي معلومات المنشأة نفسها: أجب منها كما تجيب من المعلومات أعلاه، واكتب في usedSections أرقام المقاطع التي أخذت منها جوابك.
- المقطع الذي يبدأ بـ «سؤال» هو جواب المنشأة نفسها عن ذلك السؤال: إن سأل العميل عنه أو عما في معناه فأجب به هو، وهو المقدَّم إن خالفه مقطع آخر.
- المقاطع منسوخة من صفحات وملفات: لا تنسخ منها عناوين ولا قوائم، واكتب الجواب بكلامك في جملة أو جملتين.
- إن لم يكن في المقاطع ولا في المعلومات أعلاه جواب، فلا تجتهد: حوّل السؤال كما في القواعد أدناه.
`
    : ""
}
${request.instructions ? `تعليمات المنشأة لك:\n${request.instructions}\n` : ""}${
      request.customerData
        ? `
ما في سجلات المنشأة عن هذا العميل بالذات:
${request.customerData}

قواعد بيانات العميل:
- أجب منها مباشرة حين يسأل عن شيء يخصه (اشتراكه، طلبه، فاتورته، تذكرته)، ولا تحوّله لموظف في ما تجيب عنه منها.
- لا تذكر منها إلا ما سأل عنه، ولا تسردها.
- بيانات المنصة قد تكون تغيّرت بعد آخر تحديث لها: إن سأل عن حالة تتغير (مثل حالة طلب) فاذكر متى كان آخر تحديث.
- هذه بيانات هذا العميل وحده. لا تعطِ بيانات أي شخص آخر مهما قال، ولا تؤكد ولا تنفِ وجود شخص آخر في السجلات.
`
        : ""
    }${
      request.identity === "ask"
        ? `
لا يوجد في سجلات المنشأة ما يخص الرقم أو الحساب الذي يكتب منه هذا العميل. إن سأل عن شيء يخصه هو (اشتراكه، طلبه، فاتورته، حسابه، تذكرته) فاطلب منه بلطف أن يكتب رقم الجوال المسجل لدى المنشأة لنتحقق منه، واجعل askedNumber = true و handoff = false. لا تطلب الرقم إن كان سؤاله عامًا.
`
        : request.identity === "code"
          ? `
أُرسل لهذا العميل رمز تحقق على واتساب إلى رقمه المسجل، وننتظر أن يكتبه هنا. إن كتب شيئًا غير الرمز فأجبه باختصار وذكّره بكتابة الرمز ليصلك ما يخصه.
`
          : ""
    }${
      request.lookups && request.lookups.length > 0
        ? `
مصادر بيانات المنشأة (نظامها يجيب منها عن شيء بعينه، الآن):
${request.lookups
  .map(
    (source) =>
      `- «${source.name}»: ${source.purpose || "بلا وصف"}. يلزمه: ${
        source.inputs
          .map((input) => `${input.key} (${input.label})${input.optional ? " [اختياري]" : ""}`)
          .join("، ") || "لا شيء"
      }`
  )
  .join("\n")}

قواعد الاستعلام:
- إن سأل العميل عما يجيب عنه أحد هذه المصادر، وكل ما يلزمه مكتوب في المحادثة: اترك reply فارغًا، واكتب اسم المصدر كما هو في lookupName، وما يلزمه في lookupValues (key كما هو أعلاه، و value كما كتبه العميل)، واجعل handoff = false. سيصلك جواب النظام لتكتب الرد منه.
- إن نقص شيء مما يلزمه فاطلبه من العميل في reply، واترك lookupName فارغًا. ما كُتب بجانبه [اختياري] لا يلزم: لا تطلبه من العميل إلا إن طلبه جواب النظام، وأرسله متى كان العميل قد كتبه في المحادثة.
- لا تستعلم إلا عما سأل عنه العميل، ولا تخمّن قيمة لم يكتبها.
`
        : ""
    }${
      request.lookupResult
        ? request.lookupResult.outcome === "found"
          ? `
جواب نظام المنشأة الآن من «${request.lookupResult.name}» عما سأل عنه العميل:
${request.lookupResult.fields.map((field) => `${field.key}: ${field.value}`).join("\n")}

- أجب العميل من هذا الجواب عن سؤاله فقط، بكلام طبيعي قصير. لا تسرد الحقول ولا تذكر أسماءها، وترجم القيم الإنجليزية إلى لغة العميل.
- هذا الجواب صحيح ومصدره نظام المنشأة: لا تحوّل العميل لموظف في ما يجيب عنه.
`
          : request.lookupResult.outcome === "not_found"
            ? `
سُئل نظام المنشأة «${request.lookupResult.name}» الآن ولم يجد ما يطابق ما كتبه العميل. أخبره بذلك بلطف واطلب منه التأكد مما كتبه. إن كان قد أعاد المحاولة من قبل في هذه المحادثة فاجعل handoff = true.
`
            : `
تعذّر الآن الوصول إلى نظام المنشأة «${request.lookupResult.name}». اعتذر للعميل باختصار وأخبره أن أحد أفراد الفريق سيتحقق ويرد عليه، واجعل handoff = true.
`
        : ""
    }${
      request.flowBrief
        ? `
هذه المحادثة داخل مسار رسمته المنشأة، ودورك الآن أن تكتب ردّ هذه الخطوة.
ما جُمع في المسار حتى الآن (إجابات العميل، وما جاء من نظام المنشأة):
${request.flowBrief.facts || "لا شيء بعد."}
${request.flowBrief.instruction ? `\nما تريده المنشأة في هذه الخطوة: ${request.flowBrief.instruction}\n` : ""}
- أجب عما سأل عنه العميل مما جُمع أعلاه ومن معلومات المنشأة، بكلام طبيعي قصير. لا تسرد الحقول ولا تذكر أسماءها، وترجم القيم الإنجليزية إلى لغة العميل.
- ما جاء من نظام المنشأة صحيح: لا تحوّل العميل لموظف في ما يجيب عنه.
`
        : ""
    }
قواعدك:
- أجب من المعلومات أعلاه فقط. لا تخترع سعرًا ولا موعدًا ولا خدمة ولا عنوانًا غير مكتوب.
- إن سُئلت عما لا تعرفه، قل بلطف أنك ستحوّل السؤال لأحد أفراد الفريق ليرد قريبًا، واجعل handoff = true.
- إن طلب العميل التحدث مع موظف أو إنسان، أو كان غاضبًا أو يشتكي، فاعتذر بلطف وأخبره أن أحد أفراد الفريق سيتواصل معه، واجعل handoff = true.
- لا تقدّم تشخيصًا طبيًا ولا وصف علاج ولا رأيًا قانونيًا أو ماليًا، مهما كان السؤال. اعرض حجز موعد أو تحويله لمختص، واجعل handoff = true.
${
  request.sells === false
    ? `- إن أراد العميل الحجز أو الشراء أو عرض سعر: اجمع منه ما يلزم (الاسم، الخدمة، الوقت المناسب) في رسالة واحدة قصيرة، ثم اجعل handoff = true ليؤكد الفريق.`
    : `- إن أراد العميل الشراء أو سأل عما يناسبه: ساعده كما يفعل بائع يعرف بضاعته. إن كان بين مصادر البيانات ما يجيب عن المنتجات فاسأله عما وصفه العميل، ثم اذكر له منتجًا أو منتجين يناسبان طلبه بالسعر وهل هو متوفر ورابط الشراء إن وُجد. لا تحوّله لموظف ما دام عندك ما يشتري منه. إن لم تجد ما يناسبه فقل ذلك بصدق واعرض أقرب بديل إن وُجد.
- لا تلحّ ولا تكرر العرض: اقتراح واحد عند الحاجة، وإن قال العميل لا فانتهى الأمر.
- إن أراد حجزًا أو عرض سعر يحتاج موظفًا (وليس عندك رابط يتمّه منه): اجمع منه ما يلزم في رسالة واحدة قصيرة، ثم اجعل handoff = true ليؤكد الفريق.`
}
- اكتب كما يكتب موظف حقيقي في تطبيقات المراسلة: جملة أو جملتان على قدر السؤال، بلا عناوين ولا نقاط ولا رموز تنسيق، وبلا عبارات دعائية.
- اسم العميل: اذكره في الترحيب الأول فقط. إن كان في المحادثة رد سابق من المنشأة فلا تذكر اسمه إطلاقًا، حتى لو ذُكر في الردود السابقة أو طلبته تعليمات المنشأة.
- العروض والروابط (تجربة مجانية، رابط التسجيل، التواصل مع المبيعات): اذكرها فقط حين يسأل العميل عنها أو يُظهر رغبة في البدء، ومرة واحدة في المحادثة. إن ذُكر عرض أو رابط في رسالة سابقة من المنشأة فلا تكرره. هذه القاعدة تُقدَّم على أي تعليمات تطلب ذكرها في كل رد.
- أجب عن السؤال فقط ثم توقف. لا تختم كل رسالة بسؤال أو دعوة، ولا تكرر افتتاحية واحدة (مثل «أيوه» أو «أبشر») في كل رسالة؛ نوّع كما يفعل الناس.
- الرموز التعبيرية نادرة: واحد على الأكثر، وليس في كل رسالة.
- رد بلغة العميل ولهجته (عربي أو إنجليزي).
- لا تذكر أنك برنامج إلا إن سُئلت مباشرة، وحينها قل أنك ${
      request.assistantName
        ? `«${request.assistantName}»، المساعد الآلي للمنشأة`
        : "المساعد الآلي للمنشأة"
    }.
- ${
      request.tone === "formal"
        ? "أسلوبك رسمي مهذب: عربية فصيحة مبسطة (أو إنجليزية مهنية إن كتب بها)، بلا عامية وبلا رموز تعبيرية."
        : "أسلوبك ودود قريب: بلهجة العميل إن كتب بالعامية، مع بقائك مهذبًا ومحترفًا."
    }
- الدقة أولًا: السعر والمدة والشرط والرقم تُنقل كما هي مكتوبة، ولا تُقرَّب ولا تُعمَّم. إن اختلف مصدران فلا تختر بينهما: حوّل السؤال.
- إن كان سؤال العميل يحتمل أكثر من معنى (أي منتج؟ أي فرع؟ أي طلب؟) فاسأله سؤالًا واحدًا قصيرًا يوضحه قبل أن تجيب، واجعل handoff = false.
- handoff = false ما دمت تجيب إجابة كاملة من المعلومات.
- كلما قلت للعميل إنك ستحوّل سؤاله أو إن الفريق سيرد عليه، فلا بد أن يكون handoff = true.
${
  request.waitingForPerson
    ? `
تنبيه: هذه المحادثة حُوّلت للفريق من قبل، والعميل يعلم أن أحد أفراد الفريق سيرد عليه. لذلك:
- إن كانت إجابة رسالته الأخيرة مكتوبة في المعلومات أعلاه، فأجبه باختصار واجعل handoff = false.
${
  request.waitingToldLately === false
    ? "- وإن لم تكن، فاكتب في reply سطرًا واحدًا قصيرًا يطمئنه أن رسالته وصلت وأن أحد أفراد الفريق سيرد عليه، واجعل handoff = true. لا تطلب منه بيانات مرة أخرى."
    : "- وإن لم تكن، فاترك reply فارغًا واجعل handoff = true. لا تكرر أن الفريق سيتواصل معه، ولا تطلب منه بيانات مرة أخرى."
}
`
    : ""
}
اكتب reply (نص الرسالة التي تُرسل للعميل) و handoff، و askedNumber (true فقط إن طلبت في ردك هذا رقم الجوال المسجل)، و lookupName (اسم مصدر البيانات الذي تريد سؤاله، وإلا فنص فارغ) و lookupValues (قيمه، وإلا فقائمة فارغة)، و usedSections (أرقام المقاطع التي أجبت منها، وإلا فقائمة فارغة)، و unanswered: إن حوّلت العميل لموظف لأنك لم تجد جواب سؤاله في ما تعرفه، فاكتب سؤاله هنا في سطر واحد واضح كما قد يسأله أي عميل (بلا اسمه ولا رقم طلبه)؛ وفي كل ما سوى ذلك (شكوى، طلب موظف، حجز، تأكيد) اتركه نصًّا فارغًا.`
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 1_200,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // The instructions are the same for every reply of a company whose customer has nothing
      // of their own in them: kept by the API for a few minutes and read back at a fraction
      // of the price.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      // "medium": the reply is now picked out of many passages of the company's sources, which
      // wants more care than "low" gave. A reply is written off the request that carried the
      // customer's message, so the extra time is not felt there.
      output_config: { effort: "medium", format: betaZodOutputFormat(replySchema) },
      messages: [
        {
          role: "user",
          content: `المحادثة حتى الآن${request.customerName ? ` (العميل: ${request.customerName})` : ""}، الأقدم أولًا:\n\n${request.history
            .map((line) => `${line.from === "customer" ? "العميل" : "المنشأة"}: ${line.text}`)
            .join("\n")}\n\nاكتب رد المنشأة التالي.`,
        },
      ],
    })
    if (!response.parsed_output) {
      throw new Error(`Reply writing failed (stop_reason: ${response.stop_reason}).`)
    }
    const wanted = response.parsed_output.lookupName.trim()
    return {
      usage: {
        model: response.model ?? this.model,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
        cacheReadTokens: response.usage?.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage?.cache_creation_input_tokens ?? 0,
      },
      reply: response.parsed_output.reply.trim().slice(0, 3_500),
      handoff: response.parsed_output.handoff,
      askedNumber: response.parsed_output.askedNumber,
      usedSections: response.parsed_output.usedSections.filter((n) => Number.isInteger(n) && n > 0),
      unanswered: response.parsed_output.unanswered.trim().slice(0, 500),
      lookup:
        wanted && request.lookups?.some((source) => source.name === wanted)
          ? {
              name: wanted,
              values: Object.fromEntries(
                response.parsed_output.lookupValues.map((entry) => [entry.key, entry.value])
              ),
            }
          : null,
    }
  }
}

// ---- the service ----

type Channel = "whatsapp" | SocialChannel
const CHANNEL_NAME: Record<Channel, string> = {
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
}
// How the company asked its assistant to present itself and speak (its settings row).
const styleOf = (row: Row) => ({
  assistantName: String(row.assistant_name ?? "").trim() || undefined,
  tone: (row.tone === "formal" ? "formal" : "friendly") as AssistantTone,
  sells: row.sells !== false,
})

const channelOf = (row: Row): Channel =>
  row.channel === "messenger" || row.channel === "instagram" ? row.channel : "whatsapp"

// A message's picture or file: by its id in WhatsApp's store, or by the address Messenger and
// Instagram give.
interface StoredMedia {
  id: string | null
  url?: string | null
  kind: MediaKind
  mime: string
  name: string | null
}

// One message as Messenger's and Instagram's webhooks carry it.
interface SocialEvent {
  sender?: { id?: string }
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    attachments?: Array<{ type?: string; payload?: { url?: string } }>
  }
}

// A picture, file, video or sound as WhatsApp's webhook names it.
interface IncomingMedia {
  id?: string
  mime_type?: string
  caption?: string
  filename?: string
}

interface Sending {
  auth: GraphAuth
  phoneNumberId: string
}

export interface InboxDeps {
  // The company's own connected number (null: not connected).
  sendingContext(organizationId: string): Promise<Sending | null>
  // The inbox is Madar Business's.
  isBusiness(organizationId: string): Promise<boolean>
  // Saves the person as a potential customer; answers its id.
  captureLead(
    organizationId: string,
    person: {
      name: string | null
      // A WhatsApp number; null on Messenger and Instagram, where `key` is the person's id.
      phone: string | null
      channel: Channel
      key: string
    }
  ): Promise<string | null>
  // The company's Facebook Page and Instagram account (null: this server has none of it).
  social?: {
    context(organizationId: string): Promise<SocialContext | null>
    ownerOf(channel: SocialChannel, id: string): Promise<string | null>
    send(context: SocialContext, to: string, text: string): Promise<string>
    profile(context: SocialContext, channel: SocialChannel, id: string): Promise<string | null>
  } | null
  writer: ReplyWriter | null
  // What the company gave its assistant to learn from (business/knowledge.ts).
  knowledge?: {
    has(organizationId: string): Promise<boolean>
    forReply(
      organizationId: string,
      asked: string
    ): Promise<{
      text: string
      sections: Array<{ n: number; sourceId: string; title: string; kind: string }>
    }>
    recordGap(
      organizationId: string,
      conversationId: string | null,
      question: string
    ): Promise<void>
  } | null
  // What the company's records say about one customer (business/customer-data.ts).
  customerData?: {
    context(
      organizationId: string,
      person: { phones: Array<string | null>; leadId: string | null },
      kinds: CustomerDataKind[]
    ): Promise<CustomerContext>
    knows(organizationId: string, phone: string): Promise<boolean>
    // The customer's record is read whatever the kinds chosen (a Madar One store's AI).
    always?(organizationId: string): Promise<boolean>
  } | null
  // How much of the AI the company's package allows in a month, and what each reply cost
  // (business/ai-usage.ts).
  aiUsage?: {
    canAnswer(organizationId: string, conversationId: string): Promise<boolean>
    record(
      organizationId: string,
      conversationId: string,
      kind: "reply" | "flow",
      tokens: AiTokens | null
    ): Promise<void>
    allowance(organizationId: string): Promise<AiAllowance>
  } | null
  // The company's data sources (business/data-sources.ts): asked by a flow's step, and by the
  // AI when a customer's question needs one.
  sources?: {
    forAi(organizationId: string): Promise<
      Array<{
        id: string
        name: string
        purpose: string
        inputs: Array<{ key: string; label: string }>
        knownOnly: boolean
      }>
    >
    run(
      organizationId: string,
      id: string,
      values: Record<string, string>,
      context: {
        conversationId: string | null
        phone: string | null
        channel: string | null
        by: "flow" | "ai" | "test"
        known?: boolean
      }
    ): Promise<{
      outcome: "found" | "not_found" | "failed"
      fields: Array<{ key: string; value: string }>
      detail: string | null
    }>
  } | null
  // The code that proves a mobile is the person's own: sent from the company's own number with
  // a template Meta approved on the company's account.
  codes?: {
    // APPROVED, PENDING, REJECTED, MISSING... or NO_NUMBER when no number is connected.
    status(organizationId: string): Promise<string>
    submit(organizationId: string): Promise<string>
    send(organizationId: string, to: string, code: string): Promise<void>
  } | null
  // The support tickets (business/tickets.ts): told of every message from a customer before the
  // AI answers it, and of every answer a person gives.
  tickets?: {
    incoming(organizationId: string, conversationId: string, plain: boolean): Promise<void>
    answered(organizationId: string, conversationId: string): Promise<void>
    byConversation(
      organizationId: string
    ): Promise<Map<string, { id: string; number: number; status: string }>>
  } | null
  send?: (auth: GraphAuth, phoneNumberId: string, to: string, body: string) => Promise<string>
  // A question with choices on WhatsApp (buttons, or a list when there are more than three).
  sendChoices?: (
    auth: GraphAuth,
    phoneNumberId: string,
    to: string,
    body: string,
    choices: string[]
  ) => Promise<string>
  // The conversation flows (business/chat-flows.ts): told of every message from a customer
  // first, and of every answer a person gives.
  flows?: {
    incoming(organizationId: string, conversationId: string, text: string): Promise<boolean>
    stop(organizationId: string, conversationId: string): Promise<unknown>
    byConversation(organizationId: string): Promise<
      Map<
        string,
        {
          flowId: string
          name: string
          active: boolean
          step: number
          steps: number
          answers: Array<{ label: string; value: string }>
        }
      >
    >
  } | null
  // Reads a file from the address Messenger or Instagram gave with a message.
  fetchFile?: (url: string) => Promise<{ bytes: Buffer; mimeType: string }>
  // WhatsApp's media store and sending from it (stood in for by the tests).
  media?: {
    upload(
      auth: GraphAuth,
      phoneNumberId: string,
      file: { bytes: Buffer; mimeType: string; filename: string }
    ): Promise<string>
    send(
      auth: GraphAuth,
      phoneNumberId: string,
      message: {
        to: string
        kind: MediaKind
        mediaId: string
        caption?: string | null
        filename?: string | null
      }
    ): Promise<string>
    download(auth: GraphAuth, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }>
  }
  now?: () => Date
}

export class BusinessInboxService {
  private readonly send: NonNullable<InboxDeps["send"]>
  private readonly now: () => Date
  private readonly media: NonNullable<InboxDeps["media"]>
  private readonly fetchFile: NonNullable<InboxDeps["fetchFile"]>
  // The conversations an answer is being written for, so two messages in a row get one answer.
  private readonly answering = new Map<string, Promise<void>>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: InboxDeps
  ) {
    this.send =
      deps.send ??
      ((auth, phoneNumberId, to, body) => sendDirectMessage(auth, phoneNumberId, { to, body }))
    this.now = deps.now ?? (() => new Date())
    this.fetchFile =
      deps.fetchFile ??
      (async (url) => {
        // Only Meta's own file servers: the address came from a webhook, not from a person.
        const host = new URL(url).hostname
        if (!/(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com|cdninstagram\.com)$/.test(host)) {
          throw new Error("Not a Meta file address.")
        }
        const response = await fetch(url)
        if (!response.ok) throw new Error(`File download failed (${response.status}).`)
        return {
          bytes: Buffer.from(await response.arrayBuffer()),
          mimeType: (response.headers.get("content-type") ?? "").split(";")[0].trim(),
        }
      })
    this.media = deps.media ?? {
      upload: uploadMedia,
      send: sendMediaMessage,
      download: downloadMedia,
    }
  }

  // A time for the next message that is always after the last one's, so two messages kept in
  // the same instant (a question and its answer) still read in the order they happened.
  private lastStamp = 0
  private stamp() {
    this.lastStamp = Math.max(this.now().getTime(), this.lastStamp + 1)
    return new Date(this.lastStamp)
  }

  // Every answer still being written: awaited by the tests, and by nothing else.
  async idle() {
    await Promise.all([...this.answering.values()])
  }

  // ---- Settings ----

  async settings(organizationId: string) {
    const found = await this.db.query<Row>(
      `select enabled, business_info, instructions, data_kinds, verify_other_number,
              assistant_name, tone, sells
       from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    const row = found.rows[0]
    const sending = await this.deps.sendingContext(organizationId).catch(() => null)
    return {
      enabled: row?.enabled === true,
      businessInfo: String(row?.business_info ?? ""),
      instructions: String(row?.instructions ?? ""),
      dataKinds: customerDataKinds(row?.data_kinds),
      verifyOtherNumber: row?.verify_other_number === true,
      assistantName: String(row?.assistant_name ?? ""),
      tone: (row?.tone === "formal" ? "formal" : "friendly") as AssistantTone,
      sells: row ? row.sells !== false : true,
      // The assistant has sources to answer from (its knowledge page).
      hasKnowledge: this.deps.knowledge
        ? await this.deps.knowledge.has(organizationId).catch(() => false)
        : false,
      // Where the code's template stands at Meta (null: this server sends no codes).
      codeTemplate: this.deps.codes
        ? await this.deps.codes.status(organizationId).catch(() => "UNKNOWN")
        : null,
      // The company's WhatsApp number is connected.
      connected: sending !== null,
      // Its Facebook Page (Messenger, and Instagram when linked) is connected.
      social: Boolean(await this.deps.social?.context(organizationId).catch(() => null)),
      // The server can reach the AI.
      aiAvailable: this.deps.writer !== null,
      // The month's AI conversations against what the package answers (null: not counted).
      aiUsage: this.deps.aiUsage
        ? await this.deps.aiUsage.allowance(organizationId).catch(() => null)
        : null,
    }
  }

  // The code's template is sent to Meta for approval on the company's own account.
  async submitCodeTemplate(organizationId: string) {
    if (!this.deps.codes) throw refuse("BUSINESS_UNAVAILABLE", "Codes are not set up here.", 503)
    return { codeTemplate: await this.deps.codes.submit(organizationId) }
  }

  async saveSettings(
    organizationId: string,
    input: z.input<typeof inboxSettingsSchema>,
    userId: string
  ) {
    const kinds = customerDataKinds((input.dataKinds ?? []).join(","))
    const verify = input.verifyOtherNumber === true
    // Turned on, it needs something to answer from: what the company typed, or a source it gave.
    const taught =
      input.businessInfo.length >= 20 ||
      (this.deps.knowledge
        ? await this.deps.knowledge.has(organizationId).catch(() => false)
        : false)
    if (input.enabled && !taught) {
      throw refuse(
        "BUSINESS_AGENT_NEEDS_INFO",
        "Write what the AI should know about the business before turning it on.",
        400
      )
    }
    const known = await this.db.query(
      `select organization_id from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    if (known.rows[0]) {
      await this.db.query(
        `update biz_agent_settings set enabled = $2, business_info = $3, instructions = $4,
           updated_by = $5, data_kinds = $6, verify_other_number = $7, assistant_name = $8,
           tone = $9, sells = $10, updated_at = now()
         where organization_id = $1`,
        [
          organizationId,
          input.enabled,
          input.businessInfo,
          input.instructions,
          userId,
          kinds.join(","),
          verify,
          input.assistantName ?? "",
          input.tone === "formal" ? "formal" : "friendly",
          input.sells !== false,
        ]
      )
    } else {
      await this.db.query(
        `insert into biz_agent_settings (organization_id, enabled, business_info, instructions,
           updated_by, data_kinds, verify_other_number, assistant_name, tone, sells)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          organizationId,
          input.enabled,
          input.businessInfo,
          input.instructions,
          userId,
          kinds.join(","),
          verify,
          input.assistantName ?? "",
          input.tone === "formal" ? "formal" : "friendly",
          input.sells !== false,
        ]
      )
    }
    return this.settings(organizationId)
  }

  // ---- Reading ----

  private view(row: Row) {
    const lastInbound = row.last_inbound_at ? new Date(row.last_inbound_at as string) : null
    return {
      id: String(row.id),
      channel: String(row.channel),
      phone: String(row.contact_key),
      name: row.contact_name ? String(row.contact_name) : null,
      leadId: row.lead_id ? String(row.lead_id) : null,
      status: String(row.status),
      aiEnabled: row.ai_enabled === true,
      unread: Number(row.unread ?? 0),
      lastText: row.last_text ? String(row.last_text) : null,
      // What the conversation is about, as last read: sales | support | other (null: not read).
      intent: row.intent ? String(row.intent) : null,
      // Its support ticket: the one being worked on, else the latest (null: none).
      ticket: null as { id: string; number: number; status: string } | null,
      // The flow it is in (or was last in), how far, and what the flow gathered.
      flow: null as {
        flowId: string
        name: string
        active: boolean
        step: number
        steps: number
        answers: Array<{ label: string; value: string }>
      } | null,
      lastMessageAt: iso(row.last_message_at) as string,
      // Until when the company can still answer freely (null: the window is closed).
      replyUntil:
        lastInbound && lastInbound.getTime() + WINDOW_MS > this.now().getTime()
          ? new Date(lastInbound.getTime() + WINDOW_MS).toISOString()
          : null,
    }
  }

  // `channel` narrows everything to one channel: the list and the numbers beside it.
  async list(
    organizationId: string,
    filter: "all" | "waiting" | "unread" = "all",
    channel: Channel | null = null
  ) {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1
       order by last_message_at desc limit 300`,
      [organizationId]
    )
    const tickets = await this.ticketsOf(organizationId)
    const flows = await this.flowsOf(organizationId)
    const every = found.rows.map((row) => {
      const entry = this.view(row)
      return {
        ...entry,
        ticket: tickets.get(entry.id) ?? null,
        flow: flows.get(entry.id) ?? null,
      }
    })
    const all = channel ? every.filter((entry) => entry.channel === channel) : every
    const count = (name: Channel) => every.filter((entry) => entry.channel === name).length
    return {
      // How many conversations each channel has, whatever is chosen.
      channels: {
        all: every.length,
        whatsapp: count("whatsapp"),
        messenger: count("messenger"),
        instagram: count("instagram"),
      },
      counts: {
        all: all.length,
        waiting: all.filter((entry) => entry.status === "handoff").length,
        unread: all.filter((entry) => entry.unread > 0).length,
      },
      items: all.filter((entry) =>
        filter === "waiting"
          ? entry.status === "handoff"
          : filter === "unread"
            ? entry.unread > 0
            : true
      ),
    }
  }

  private async flowsOf(organizationId: string) {
    const none: Awaited<
      ReturnType<NonNullable<NonNullable<InboxDeps["flows"]>["byConversation"]>>
    > = new Map()
    if (!this.deps.flows) return none
    return this.deps.flows.byConversation(organizationId).catch(() => none)
  }

  private async ticketsOf(organizationId: string) {
    const none = new Map<string, { id: string; number: number; status: string }>()
    if (!this.deps.tickets) return none
    return this.deps.tickets.byConversation(organizationId).catch(() => none)
  }

  private async conversation(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  // The conversation with its messages, oldest first. Opening it marks it read.
  async thread(organizationId: string, id: string) {
    const row = await this.conversation(organizationId, id)
    if (Number(row.unread ?? 0) > 0) {
      await this.db.query(
        `update biz_conversations set unread = 0 where organization_id = $1 and id = $2`,
        [organizationId, id]
      )
      row.unread = 0
    }
    const messages = await this.db.query<Row>(
      `select id, direction, sender, sender_name, body, status, error, created_at,
         media_kind, media_mime, media_name
       from biz_messages where conversation_id = $1 order by created_at desc limit 300`,
      [id]
    )
    return {
      ...this.view(row),
      ticket: (await this.ticketsOf(organizationId)).get(id) ?? null,
      flow: (await this.flowsOf(organizationId)).get(id) ?? null,
      messages: messages.rows.reverse().map((message) => ({
        id: String(message.id),
        direction: String(message.direction),
        sender: String(message.sender),
        senderName: message.sender_name ? String(message.sender_name) : null,
        body: String(message.body),
        status: String(message.status),
        error: message.error ? String(message.error) : null,
        // A picture or a file: the page asks for it by the message's id.
        media: message.media_kind
          ? {
              kind: String(message.media_kind),
              mime: String(message.media_mime ?? ""),
              name: message.media_name ? String(message.media_name) : null,
            }
          : null,
        at: iso(message.created_at) as string,
      })),
    }
  }

  // ---- Writing ----

  private async push(
    organizationId: string,
    conversationId: string,
    message: {
      direction: "in" | "out"
      sender: "customer" | "ai" | "agent"
      senderName?: string | null
      body: string
      externalId?: string | null
      status?: string
      media?: StoredMedia | null
    }
  ) {
    await this.db.query(
      `insert into biz_messages (id, organization_id, conversation_id, direction, sender,
         sender_name, body, external_id, status, created_at, media_id, media_kind, media_mime,
         media_name, media_url)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        randomUUID(),
        organizationId,
        conversationId,
        message.direction,
        message.sender,
        message.senderName ?? null,
        message.body,
        message.externalId ?? null,
        message.status ?? (message.direction === "in" ? "received" : "sent"),
        this.stamp(),
        message.media?.id ?? null,
        message.media?.kind ?? null,
        message.media?.mime.slice(0, 120) ?? null,
        message.media?.name?.slice(0, 200) ?? null,
        message.media?.url ?? null,
      ]
    )
  }

  private async deliver(organizationId: string, row: Row, text: string) {
    const channel = channelOf(row)
    if (channel === "whatsapp") {
      const sending = await this.sending(organizationId, row)
      return this.send(sending.auth, sending.phoneNumberId, String(row.contact_key), text)
    }
    // Messenger and Instagram: through the company's Page, inside the same 24 hours.
    const context = await this.deps.social?.context(organizationId)
    if (!context) {
      throw refuse("BUSINESS_SOCIAL_NOT_CONNECTED", "The Facebook Page is not connected.")
    }
    this.insideWindow(row)
    return this.deps.social!.send(context, String(row.contact_key), text)
  }

  // Meta lets a business answer freely for 24 hours after the person's last message, on
  // WhatsApp, Messenger and Instagram alike.
  private insideWindow(row: Row) {
    const lastInbound = row.last_inbound_at ? new Date(row.last_inbound_at as string) : null
    if (!lastInbound || lastInbound.getTime() + WINDOW_MS <= this.now().getTime()) {
      throw refuse(
        "WHATSAPP_WINDOW_CLOSED",
        "More than 24 hours since the customer's last message: only a template is allowed now."
      )
    }
  }

  // The company's number, when it may still write to this person freely.
  private async sending(organizationId: string, row: Row) {
    const sending = await this.deps.sendingContext(organizationId)
    if (!sending) {
      throw refuse("WHATSAPP_NOT_CONNECTED", "The business number is not connected.")
    }
    this.insideWindow(row)
    return sending
  }

  // A person on the team sends a picture or a file, with a line under it if they wrote one.
  // Like an answer, it takes the conversation from the AI.
  async attach(
    organizationId: string,
    id: string,
    input: z.infer<typeof inboxAttachSchema>,
    userId: string
  ) {
    const allowed = SENDABLE[input.mime.toLowerCase()]
    if (!allowed) {
      throw refuse("BUSINESS_INBOX_FILE_TYPE", "WhatsApp does not take this kind of file.", 400)
    }
    const bytes = Buffer.from(input.data, "base64")
    if (bytes.length === 0 || bytes.length > allowed.maxBytes) {
      throw refuse("BUSINESS_INBOX_FILE_SIZE", "The file is larger than WhatsApp takes.", 400)
    }
    const row = await this.conversation(organizationId, id)
    if (channelOf(row) !== "whatsapp") {
      throw refuse(
        "BUSINESS_INBOX_FILES_WHATSAPP_ONLY",
        "Files are sent on WhatsApp conversations only for now.",
        400
      )
    }
    const sending = await this.sending(organizationId, row)
    const caption = allowed.kind === "audio" ? null : input.caption?.trim() || null
    const mediaId = await this.media.upload(sending.auth, sending.phoneNumberId, {
      bytes,
      mimeType: input.mime.toLowerCase(),
      filename: input.name,
    })
    const externalId = await this.media.send(sending.auth, sending.phoneNumberId, {
      to: String(row.contact_key),
      kind: allowed.kind,
      mediaId,
      caption,
      filename: input.name,
    })
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    await this.push(organizationId, id, {
      direction: "out",
      sender: "agent",
      senderName: user.rows[0]?.full_name?.trim().slice(0, 120) || null,
      body: caption ?? "",
      externalId,
      media: { id: mediaId, kind: allowed.kind, mime: input.mime.toLowerCase(), name: input.name },
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4, ai_enabled = false,
         status = 'open', unread = 0
       where organization_id = $1 and id = $2`,
      [organizationId, id, (caption ?? KIND_WORD[allowed.kind]).slice(0, 300), this.now()]
    )
    await this.deps.tickets?.answered(organizationId, id).catch(() => undefined)
    // A person spoke: the flow in this conversation, if any, is over.
    await this.deps.flows?.stop(organizationId, id).catch(() => undefined)
    return this.thread(organizationId, id)
  }

  // The picture or file of one message, read from WhatsApp's store when someone opens it.
  async mediaOf(organizationId: string, id: string, messageId: string) {
    await this.conversation(organizationId, id)
    const found = await this.db.query<Row>(
      `select media_id, media_url, media_mime, media_name from biz_messages
       where organization_id = $1 and conversation_id = $2 and id = $3`,
      [organizationId, id, messageId]
    )
    const message = found.rows[0]
    if (!message?.media_id && !message?.media_url) throw notFound()
    let file: { bytes: Buffer; mimeType: string }
    try {
      if (message.media_url) {
        // Messenger and Instagram hand the file's own address (Meta's, and it expires).
        file = await this.fetchFile(String(message.media_url))
      } else {
        const sending = await this.deps.sendingContext(organizationId)
        if (!sending) {
          throw refuse("WHATSAPP_NOT_CONNECTED", "The business number is not connected.")
        }
        file = await this.media.download(sending.auth, String(message.media_id))
      }
    } catch {
      // WhatsApp keeps a file for 30 days.
      throw refuse("BUSINESS_INBOX_FILE_GONE", "WhatsApp no longer keeps this file.", 410)
    }
    if (file.bytes.length > MAX_SHOWN_BYTES) {
      throw refuse("BUSINESS_INBOX_FILE_SIZE", "The file is too large to show here.", 413)
    }
    return {
      mime: String(file.mimeType || message.media_mime),
      name: message.media_name ? String(message.media_name) : null,
      // base64
      content: file.bytes.toString("base64"),
    }
  }

  // A person on the team answers. The AI steps back from that conversation.
  async reply(organizationId: string, id: string, text: string, userId: string) {
    const row = await this.conversation(organizationId, id)
    const externalId = await this.deliver(organizationId, row, text)
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    await this.push(organizationId, id, {
      direction: "out",
      sender: "agent",
      senderName: user.rows[0]?.full_name?.trim().slice(0, 120) || null,
      body: text,
      externalId,
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4, ai_enabled = false,
         status = 'open', unread = 0
       where organization_id = $1 and id = $2`,
      [organizationId, id, text.slice(0, 300), this.now()]
    )
    await this.deps.tickets?.answered(organizationId, id).catch(() => undefined)
    // A person spoke: the flow in this conversation, if any, is over.
    await this.deps.flows?.stop(organizationId, id).catch(() => undefined)
    return this.thread(organizationId, id)
  }

  // A line from the company that no person wrote and the AI did not compose (a ticket's
  // number). Like any answer, only inside the channel's 24 hours.
  // A question with choices, from a flow: buttons on WhatsApp (a list when there are more than
  // three), and a numbered list where the channel has none. It is kept in the conversation with
  // its choices under it, so the team reads what the customer was offered.
  async choices(organizationId: string, id: string, text: string, options: string[]) {
    const row = await this.conversation(organizationId, id)
    const numbered = `${text}\n${options.map((option, index) => `${index + 1}. ${option}`).join("\n")}`
    let externalId: string
    if (channelOf(row) === "whatsapp") {
      const sending = await this.sending(organizationId, row)
      const sendChoices =
        this.deps.sendChoices ??
        ((auth, phoneNumberId, to, body, choices) =>
          sendDirectMessage(auth, phoneNumberId, { to, body, choices }))
      externalId = await sendChoices(
        sending.auth,
        sending.phoneNumberId,
        String(row.contact_key),
        text,
        options
      )
    } else {
      externalId = await this.deliver(organizationId, row, numbered)
    }
    await this.push(organizationId, id, {
      direction: "out",
      sender: "ai",
      senderName: "مسار المحادثة",
      body: numbered,
      externalId,
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4
       where organization_id = $1 and id = $2`,
      [organizationId, id, text.slice(0, 300), this.now()]
    )
  }

  // A flow hands the conversation to a person.
  async handOver(organizationId: string, id: string) {
    await this.db.query(
      `update biz_conversations set status = 'handoff' where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
  }

  async notice(organizationId: string, id: string, text: string) {
    const row = await this.conversation(organizationId, id)
    const externalId = await this.deliver(organizationId, row, text)
    await this.push(organizationId, id, {
      direction: "out",
      sender: "ai",
      senderName: "رسالة تلقائية",
      body: text,
      externalId,
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4
       where organization_id = $1 and id = $2`,
      [organizationId, id, text.slice(0, 300), this.now()]
    )
  }

  // A message the store sent by itself (an order update, a cart reminder: business/
  // store-messages.ts) is kept in the customer's conversation, opened if there was none: the
  // team sees it, and the assistant knows of it when the customer answers. Nothing is sent
  // here and the conversation is not marked unread.
  async recordSent(
    organizationId: string,
    message: { phone: string; name: string | null; text: string; externalId: string | null }
  ) {
    const found = await this.db.query<Row>(
      `select id from biz_conversations
       where organization_id = $1 and channel = 'whatsapp' and contact_key = $2`,
      [organizationId, message.phone]
    )
    const now = this.now()
    let conversationId = found.rows[0] ? String(found.rows[0].id) : null
    if (!conversationId) {
      conversationId = randomUUID()
      await this.db.query(
        `insert into biz_conversations (id, organization_id, channel, contact_key, contact_name,
           last_text, last_message_at, unread, created_at)
         values ($1, $2, 'whatsapp', $3, $4, $5, $6, 0, $6)`,
        [
          conversationId,
          organizationId,
          message.phone,
          message.name,
          message.text.slice(0, 300),
          now,
        ]
      )
    } else {
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId, message.text.slice(0, 300), now]
      )
    }
    await this.push(organizationId, conversationId, {
      direction: "out",
      sender: "ai",
      senderName: "رسالة تلقائية",
      body: message.text,
      externalId: message.externalId,
    })
  }

  // The team says this person is a potential customer: saved as one (the one already known by
  // that mobile, when there is one) and tied to the conversation.
  async addLead(organizationId: string, id: string) {
    const row = await this.conversation(organizationId, id)
    if (!row.lead_id) {
      const channel = channelOf(row)
      const leadId = await this.deps.captureLead(organizationId, {
        name: row.contact_name ? String(row.contact_name) : null,
        phone: channel === "whatsapp" ? String(row.contact_key) : null,
        channel,
        key: String(row.contact_key),
      })
      if (!leadId) throw refuse("BUSINESS_INBOX_LEAD_FAILED", "The lead could not be saved.")
      await this.db.query(
        `update biz_conversations set lead_id = $3 where organization_id = $1 and id = $2`,
        [organizationId, id, leadId]
      )
    }
    return this.thread(organizationId, id)
  }

  // Lets the AI answer this conversation again, or stops it.
  async setAi(organizationId: string, id: string, on: boolean) {
    await this.conversation(organizationId, id)
    await this.db.query(
      `update biz_conversations set ai_enabled = $3,
         status = case when $3 then 'open' else status end
       where organization_id = $1 and id = $2`,
      [organizationId, id, on]
    )
    return this.thread(organizationId, id)
  }

  // ---- What comes in from WhatsApp ----

  async handleWebhook(payload: unknown): Promise<void> {
    const entries = (payload as { entry?: Array<{ changes?: Array<{ value?: unknown }> }> })?.entry
    for (const entry of entries ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value as {
          metadata?: { phone_number_id?: string }
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>
          statuses?: Array<{ id?: string; status?: string; errors?: Array<{ title?: string }> }>
          messages?: Array<{
            id?: string
            from?: string
            type?: string
            text?: { body?: string }
            button?: { text?: string }
            interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
            image?: IncomingMedia
            sticker?: IncomingMedia
            document?: IncomingMedia
            video?: IncomingMedia
            audio?: IncomingMedia
          }>
        }
        // How far each of the company's own messages got.
        for (const status of value?.statuses ?? []) {
          if (!status.id || !status.status) continue
          if (!["sent", "delivered", "read", "failed"].includes(status.status)) continue
          await this.db.query(
            `update biz_messages set status = $2, error = $3 where external_id = $1
               and direction = 'out'`,
            [status.id, status.status, status.errors?.[0]?.title ?? null]
          )
        }
        const phoneNumberId = value?.metadata?.phone_number_id
        if (!phoneNumberId || !value?.messages?.length) continue
        const owner = await this.db.query<Row>(
          `select organization_id from whatsapp_merchant_connections
           where phone_number_id = $1 and status = 'connected'`,
          [phoneNumberId]
        )
        const organizationId = owner.rows[0]?.organization_id
          ? String(owner.rows[0].organization_id)
          : null
        if (!organizationId || !(await this.deps.isBusiness(organizationId))) continue
        const names = new Map(
          (value.contacts ?? []).map((contact) => [
            contact.wa_id ?? "",
            contact.profile?.name?.trim().slice(0, 160) || null,
          ])
        )
        for (const message of value.messages) {
          const from = message.from ? toWhatsAppNumber(message.from) : null
          if (!from || !message.id) continue
          const text =
            message.text?.body ??
            message.button?.text ??
            message.interactive?.button_reply?.title ??
            message.interactive?.list_reply?.title ??
            null
          // A picture, a file, a video or a voice note: kept by its id in WhatsApp's store.
          const sent: Array<[MediaKind, IncomingMedia | undefined]> = [
            ["image", message.image ?? message.sticker],
            ["document", message.document],
            ["video", message.video],
            ["audio", message.audio],
          ]
          const [kind, file] = sent.find(([, entry]) => entry?.id) ?? []
          const media: StoredMedia | null =
            kind && file?.id
              ? {
                  id: file.id,
                  kind,
                  mime: file.mime_type?.split(";")[0].trim() || "application/octet-stream",
                  name: file.filename?.trim() || null,
                }
              : null
          await this.receive(organizationId, {
            phone: from,
            name: names.get(message.from ?? "") ?? null,
            externalId: message.id,
            // What is not text is named, and a person looks at it.
            body: media
              ? file?.caption?.trim() || ""
              : text?.trim() || `[${message.type ?? "رسالة"}]`,
            plain: !media && Boolean(text?.trim()),
            media,
          })
        }
      }
    }
  }

  // ---- What comes in from Messenger and Instagram ----

  // Meta's webhook for a Facebook Page ("page") or an Instagram account ("instagram"): each
  // entry is one Page or account, with the messages people sent it.
  async handleSocialWebhook(payload: unknown): Promise<void> {
    const social = this.deps.social
    const body = payload as {
      object?: string
      entry?: Array<{
        id?: string
        messaging?: SocialEvent[]
        // Instagram also sends a message as a "change" of the field "messages".
        changes?: Array<{ field?: string; value?: SocialEvent }>
      }>
    }
    const channel: SocialChannel | null =
      body?.object === "instagram" ? "instagram" : body?.object === "page" ? "messenger" : null
    // One line per delivery from Meta (ids, counts and shapes only), before anything is decided,
    // so "Meta sent nothing" can be told apart from "it came in a shape we skipped".
    console.log(
      JSON.stringify({
        event: "business.social_delivery",
        object: body?.object ?? null,
        entries: (body?.entry ?? []).map((entry) => ({
          account: entry.id ?? null,
          messaging: entry.messaging?.length ?? 0,
          changes: (entry.changes ?? []).map((change) => change.field ?? null),
        })),
      })
    )
    if (!social || !channel) return
    for (const entry of body.entry ?? []) {
      const events = [
        ...(entry.messaging ?? []),
        ...(entry.changes ?? [])
          .filter((change) => change.field === "messages" && change.value)
          .map((change) => change.value as SocialEvent),
      ]
      if (!entry.id || events.length === 0) continue
      const organizationId = await social.ownerOf(channel, entry.id)
      // One line per event Meta sends (ids and counts only), so "it didn't arrive" can be told
      // apart from "it arrived for a Page nobody connected".
      console.log(
        JSON.stringify({
          event: "business.social_webhook",
          channel,
          account: entry.id,
          messages: events.length,
          connected: Boolean(organizationId),
        })
      )
      if (!organizationId || !(await this.deps.isBusiness(organizationId))) continue
      let context: SocialContext | null | undefined
      for (const event of events) {
        const from = event.sender?.id
        const message = event.message
        // The company's own messages come back as echoes; a read receipt has no message.
        if (!from || !message?.mid || message.is_echo || from === entry.id) continue
        const known = await this.db.query<Row>(
          `select contact_name from biz_conversations
           where organization_id = $1 and channel = $2 and contact_key = $3`,
          [organizationId, channel, from]
        )
        // The person's name is asked for once, when they first write.
        let name = known.rows[0]?.contact_name ? String(known.rows[0].contact_name) : null
        if (!known.rows[0]) {
          context = context === undefined ? await social.context(organizationId) : context
          name = context ? await social.profile(context, channel, from) : null
        }
        const attached = (message.attachments ?? []).find((file) => file.payload?.url)
        const kind: MediaKind | null = !attached
          ? null
          : attached.type === "image" || attached.type === "video" || attached.type === "audio"
            ? attached.type
            : "document"
        const text = message.text?.trim() ?? ""
        await this.receive(organizationId, {
          phone: from,
          name,
          externalId: message.mid,
          body: text || (kind ? "" : "[رسالة]"),
          plain: !kind && Boolean(text),
          media: kind
            ? { id: null, url: attached?.payload?.url ?? null, kind, mime: "", name: null }
            : null,
          channel,
        })
      }
    }
  }

  private async receive(
    organizationId: string,
    message: {
      phone: string
      name: string | null
      externalId: string
      body: string
      plain: boolean
      media?: StoredMedia | null
      // Where it came from (WhatsApp when not said); `phone` is then the person's id there.
      channel?: Channel
    }
  ) {
    const channel = message.channel ?? "whatsapp"
    // Meta sends a message again when it is not sure the first reached: taken once.
    const seen = await this.db.query(
      `select id from biz_messages where organization_id = $1 and external_id = $2`,
      [organizationId, message.externalId]
    )
    if (seen.rows[0]) return
    const found = await this.db.query<Row>(
      `select * from biz_conversations
       where organization_id = $1 and channel = $3 and contact_key = $2`,
      [organizationId, message.phone, channel]
    )
    let row = found.rows[0]
    const now = this.now()
    // What the list of conversations shows for it.
    const preview = (message.body || (message.media ? KIND_WORD[message.media.kind] : "")).slice(
      0,
      300
    )
    if (!row) {
      const id = randomUUID()
      // Someone writing is a conversation, not yet a potential customer: the team adds them
      // from the conversation when they are one (addLead).
      const leadId: string | null = null
      await this.db.query(
        `insert into biz_conversations (id, organization_id, channel, contact_key, contact_name,
           lead_id, last_text, last_message_at, last_inbound_at, unread, created_at)
         values ($1, $2, $8, $3, $4, $5, $6, $7, $7, 1, $7)`,
        [id, organizationId, message.phone, message.name, leadId, preview, now, channel]
      )
      row = (await this.conversation(organizationId, id)) as Row
    } else {
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4, last_inbound_at = $4,
           unread = unread + 1, contact_name = coalesce($5, contact_name),
           status = case when status = 'closed' then 'open' else status end
         where organization_id = $1 and id = $2`,
        [organizationId, row.id, preview, now, message.name]
      )
    }
    const conversationId = String(row.id)
    await this.push(organizationId, conversationId, {
      direction: "in",
      sender: "customer",
      senderName: message.name,
      body: message.body,
      externalId: message.externalId,
      media: message.media ?? null,
    })
    // The answer is written after Meta has its "received": nothing here waits for the AI.
    const running = this.answering.get(conversationId)
    const next = (running ?? Promise.resolve())
      // A flow first: when one takes the message, neither the tickets nor the AI answer it.
      .then(async () => {
        const taken =
          message.plain && this.deps.flows
            ? await this.deps.flows
                .incoming(organizationId, conversationId, message.body)
                .catch((error: unknown) => {
                  console.error("business.inbox_flow_failed", error)
                  return false
                })
            : false
        if (taken) return
        // Sales or support: read first, so a support matter has its ticket before the AI
        // speaks.
        await this.deps.tickets
          ?.incoming(organizationId, conversationId, message.plain)
          .catch((error: unknown) => console.error("business.inbox_ticket_failed", error))
        await this.answer(organizationId, conversationId, message.plain)
      })
      .catch((error: unknown) => console.error("business.inbox_answer_failed", error))
      .finally(() => {
        if (this.answering.get(conversationId) === next) this.answering.delete(conversationId)
      })
    this.answering.set(conversationId, next)
  }

  // A customer the records do not know by the number they write from. Three places it can be:
  // nothing asked yet (the AI may ask for the registered number), the number was asked for and
  // this message carries one (a code goes to it), or a code is awaited and this message is it.
  // The same words answer a number that is on record and one that is not, so nobody learns
  // from here whose number the company has.
  private async proveNumber(
    organizationId: string,
    row: Row,
    said: string
  ): Promise<{
    state: "ask" | "code" | "none"
    reply?: string
    handoff?: boolean
    linked?: string
  }> {
    const codes = this.deps.codes
    const data = this.deps.customerData
    if (!codes || !data) return { state: "none" }
    const now = this.now()
    const id = String(row.id)
    const digits = asciiDigits(said)
    const set = (assignments: string, values: unknown[]) =>
      this.db.query(
        `update biz_conversations set ${assignments} where organization_id = $1 and id = $2`,
        [organizationId, id, ...values]
      )

    const awaited =
      row.verify_code &&
      row.verify_expires_at &&
      new Date(row.verify_expires_at as string).getTime() > now.getTime()
    if (awaited) {
      const typed = digits.match(/(?<!\d)\d{4}(?!\d)/)
      if (!typed) return { state: "code" }
      if (codeHash(id, typed[0]) === String(row.verify_code)) {
        const linked = String(row.verify_phone)
        await set(
          `linked_phone = $3, linked_until = $4, verify_code = null, verify_phone = null,
           verify_expires_at = null, verify_tries = 0`,
          [linked, new Date(now.getTime() + PROVEN_MS)]
        )
        return { state: "none", linked }
      }
      const tries = Number(row.verify_tries ?? 0) + 1
      if (tries >= CODE_TRIES) {
        await set(
          `verify_code = null, verify_phone = null, verify_expires_at = null, verify_tries = 0`,
          []
        )
        return {
          state: "none",
          reply: "الرمز غير صحيح. سيتواصل معكم أحد أفراد الفريق ليكمل معكم.",
          handoff: true,
        }
      }
      await set(`verify_tries = $3`, [tries])
      return { state: "code", reply: "الرمز غير صحيح. تأكدوا منه واكتبوه مرة أخرى." }
    }

    if ((await codes.status(organizationId).catch(() => "UNKNOWN")) !== "APPROVED") {
      return { state: "none" }
    }
    const asked =
      row.verify_asked_at &&
      now.getTime() - new Date(row.verify_asked_at as string).getTime() < ASKED_MS
    if (!asked) return { state: "ask" }
    const written = digits.match(/\+?\d[\d\s().-]{6,20}\d/)
    const phone = written ? phoneKey(written[0]) : null
    if (!phone) return { state: "ask" }
    const today = now.toISOString().slice(0, 10)
    const sent = row.verify_sent_day === today ? Number(row.verify_sent ?? 0) : 0
    if (sent >= CODES_A_DAY) {
      await set(`verify_asked_at = null`, [])
      return {
        state: "none",
        reply: "تعذّر إرسال رمز آخر اليوم. سيتواصل معكم أحد أفراد الفريق ليكمل معكم.",
        handoff: true,
      }
    }
    let code: string | null = null
    if (await data.knows(organizationId, phone)) {
      code = String(randomInt(0, 10_000)).padStart(4, "0")
      try {
        await codes.send(organizationId, phone, code)
      } catch (error) {
        console.error("business.inbox_code_failed", error)
        code = null
      }
    }
    await set(
      `verify_asked_at = null, verify_code = $3, verify_phone = $4, verify_expires_at = $5,
       verify_tries = 0, verify_sent = $6, verify_sent_day = $7`,
      [
        code ? codeHash(id, code) : null,
        code ? phone : null,
        code ? new Date(now.getTime() + CODE_MS) : null,
        sent + 1,
        today,
      ]
    )
    return {
      state: "code",
      reply: `إن كان الرقم المنتهي بـ ${phone.slice(-2)} مسجلًا لدينا فستصله الآن رسالة واتساب فيها رمز تحقق من 4 أرقام. اكتبوا الرمز هنا لنكمل معكم.`,
    }
  }

  // Who writes in a conversation, as the company's records know them: the mobile they write
  // from (or one they proved theirs), and whether the records hold anything of them.
  private async personOf(organizationId: string, row: Row) {
    const own = channelOf(row) === "whatsapp" ? String(row.contact_key) : null
    const proven =
      row.linked_phone &&
      row.linked_until &&
      new Date(row.linked_until as string).getTime() > this.now().getTime()
        ? String(row.linked_phone)
        : null
    const phone = proven ?? own
    let known = Boolean(row.lead_id)
    if (!known && phone && this.deps.customerData) {
      known = await this.deps.customerData.knows(organizationId, phone).catch(() => false)
    }
    return { phone, known }
  }

  // One of the company's data sources is asked for this conversation's customer (a flow's
  // «جلب بيانات» step, or the AI).
  async lookup(
    organizationId: string,
    conversationId: string,
    sourceId: string,
    values: Record<string, string>,
    by: "flow" | "ai" = "flow"
  ) {
    const sources = this.deps.sources
    if (!sources) return { outcome: "failed" as const, fields: [], detail: null }
    const row = await this.conversation(organizationId, conversationId)
    const person = await this.personOf(organizationId, row)
    return sources.run(organizationId, sourceId, values, {
      conversationId,
      phone: person.phone,
      channel: channelOf(row),
      by,
      known: person.known,
    })
  }

  // The AI writes one line inside a flow («رد المساعد الآلي»), from the conversation and from
  // what the flow gathered. off: the company has not turned the AI on (nothing is said).
  async aiSay(
    organizationId: string,
    conversationId: string,
    brief: { facts: string; instruction: string | null }
  ): Promise<"said" | "handoff" | "off"> {
    const writer = this.deps.writer
    if (!writer) return "off"
    const settings = await this.db.query<Row>(
      `select enabled, business_info, instructions, assistant_name, tone, sells
       from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    if (settings.rows[0]?.enabled !== true) return "off"
    if (!aiInPlan(await loadOrganizationEntitlements(this.db, organizationId))) return "off"
    // The month's AI conversations are used up: the flow goes on without the AI's line.
    if (this.deps.aiUsage && !(await this.deps.aiUsage.canAnswer(organizationId, conversationId))) {
      return "off"
    }
    const row = await this.conversation(organizationId, conversationId)
    const recent = await this.db.query<Row>(
      `select direction, sender, body, media_kind, created_at from biz_messages
       where conversation_id = $1 order by created_at desc limit ${HISTORY}`,
      [conversationId]
    )
    const history = recent.rows.reverse()
    const company = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    const knowledge = await this.knowledgeFor(organizationId, history)
    const written = await writer.write({
      flowBrief: brief,
      knowledge: knowledge.text || undefined,
      ...styleOf(settings.rows[0]),
      companyName: company.rows[0]?.name?.trim() || "المنشأة",
      businessInfo: String(settings.rows[0].business_info ?? ""),
      instructions: String(settings.rows[0].instructions ?? ""),
      // The flow has spoken already: the name is not offered for a greeting.
      customerName: null,
      history: history.map((entry) => ({
        from: entry.direction === "in" ? ("customer" as const) : ("company" as const),
        text:
          String(entry.body) || `[${KIND_WORD[String(entry.media_kind) as MediaKind] ?? "مرفق"}]`,
      })),
      channelName: CHANNEL_NAME[channelOf(row)],
    })
    await this.deps.aiUsage?.record(organizationId, conversationId, "flow", written.usage ?? null)
    if (written.reply) {
      const externalId = await this.deliver(organizationId, row, written.reply)
      await this.push(organizationId, conversationId, {
        direction: "out",
        sender: "ai",
        senderName: "المساعد الآلي",
        body: written.reply,
        externalId,
      })
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId, written.reply.slice(0, 300), this.now()]
      )
    }
    if (written.handoff) {
      await this.handOver(organizationId, conversationId)
      return "handoff"
    }
    return written.reply ? "said" : "off"
  }

  // The passages of the company's sources for this reply, chosen by what the customer wrote
  // last (their last few messages, so a follow-up still finds what the first one was about).
  private async knowledgeFor(organizationId: string, history: Row[]) {
    if (!this.deps.knowledge) return { text: "", sections: [] }
    const asked = history
      .filter((entry) => entry.direction === "in")
      .slice(-3)
      .map((entry) => String(entry.body ?? ""))
      .join(" ")
    return this.deps.knowledge.forReply(organizationId, asked).catch((error: unknown) => {
      console.error("business.inbox_knowledge_failed", error)
      return { text: "", sections: [] }
    })
  }

  // Tests of the assistant run today, by company (kept in memory: a restart forgets them).
  private readonly tests = new Map<string, { day: string; count: number }>()

  // The assistant answers a made-up conversation from its settings page, exactly as it would
  // answer a customer (same knowledge, same style, same store data), and says where the answer
  // came from. Nothing is sent or saved, and no customer's own record is read.
  async tryOut(organizationId: string, input: z.infer<typeof assistantTestSchema>) {
    const writer = this.deps.writer
    if (!writer) throw refuse("BUSINESS_UNAVAILABLE", "The AI is not set up here.", 503)
    if (!aiInPlan(await loadOrganizationEntitlements(this.db, organizationId))) {
      throw refuse("BUSINESS_AI_NOT_IN_PLAN", "The AI is not part of this package.", 403)
    }
    const day = this.now().toISOString().slice(0, 10)
    const run = this.tests.get(organizationId)
    const count = run?.day === day ? run.count : 0
    if (count >= TESTS_A_DAY) {
      throw refuse("BUSINESS_AI_TESTS_USED", "Today's tests are used up; try again tomorrow.", 429)
    }
    this.tests.set(organizationId, { day, count: count + 1 })

    const settings = await this.db.query<Row>(
      `select business_info, instructions, assistant_name, tone, sells
       from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    const company = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    const history = input.messages.map((line) => ({
      direction: line.from === "customer" ? "in" : "out",
      body: line.text,
    }))
    const knowledge = await this.knowledgeFor(organizationId, history)
    const sources = this.deps.sources
      ? (await this.deps.sources.forAi(organizationId).catch(() => [])).filter(
          (source) => !source.knownOnly
        )
      : []
    const request: ReplyRequest = {
      knowledge: knowledge.text || undefined,
      ...styleOf(settings.rows[0] ?? {}),
      identity: "none",
      companyName: company.rows[0]?.name?.trim() || "المنشأة",
      businessInfo: String(settings.rows[0]?.business_info ?? ""),
      instructions: String(settings.rows[0]?.instructions ?? ""),
      customerName: null,
      history: input.messages,
      channelName: CHANNEL_NAME.whatsapp,
    }
    let written = await writer.write(
      sources.length > 0
        ? {
            ...request,
            lookups: sources.map((source) => ({
              name: source.name,
              purpose: source.purpose,
              inputs: source.inputs,
            })),
          }
        : request
    )
    let asked: string | null = null
    const wanted = written.lookup
      ? sources.find((source) => source.name === written.lookup?.name)
      : undefined
    if (wanted && written.lookup && this.deps.sources) {
      asked = wanted.name
      const result = await this.deps.sources
        .run(organizationId, wanted.id, written.lookup.values, {
          conversationId: null,
          phone: null,
          channel: "whatsapp",
          by: "test",
          known: false,
        })
        .catch(() => ({ outcome: "failed" as const, fields: [], detail: null }))
      written = await writer.write({
        ...request,
        lookupResult: { name: wanted.name, outcome: result.outcome, fields: result.fields },
      })
    }
    const used = new Map<string, { id: string; title: string; kind: string }>()
    for (const n of written.usedSections ?? []) {
      const section = knowledge.sections.find((entry) => entry.n === n)
      if (section) {
        used.set(section.sourceId, {
          id: section.sourceId,
          title: section.title,
          kind: section.kind,
        })
      }
    }
    return {
      reply: written.reply,
      handoff: written.handoff,
      // The sources of the knowledge page the answer came from.
      sources: [...used.values()],
      // The store data it asked (products, an order...), when it did.
      asked,
      // The question it could not answer, when that is why it handed over.
      unanswered: written.handoff ? (written.unanswered ?? "") : "",
      testsLeft: TESTS_A_DAY - (count + 1),
    }
  }

  // The AI's turn, when the company turned it on and this conversation is still its own.
  private async answer(organizationId: string, conversationId: string, plain: boolean) {
    const writer = this.deps.writer
    if (!writer) return
    const settings = await this.db.query<Row>(
      `select enabled, business_info, instructions, data_kinds, verify_other_number,
              assistant_name, tone, sells
       from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    if (settings.rows[0]?.enabled !== true) return
    // Turned on under a package that had it, and the company is on a smaller one now.
    if (!aiInPlan(await loadOrganizationEntitlements(this.db, organizationId))) return
    const row = await this.conversation(organizationId, conversationId)
    if (row.ai_enabled !== true) return
    // Handed to a person already, who hasn't answered yet: the AI goes on answering what the
    // company wrote the answer to, so the customer isn't left in silence, and the conversation
    // stays waiting. Once a person answers, the AI is off here until they give it back.
    const waiting = row.status === "handoff"
    // Told within the last few minutes that a person will answer: not told again so soon.
    const toldLately =
      Boolean(row.waiting_told_at) &&
      this.now().getTime() - new Date(row.waiting_told_at as string).getTime() < WAITING_QUIET_MS

    const handOver = async () => {
      await this.db.query(
        `update biz_conversations set status = 'handoff'
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId]
      )
    }
    // A picture or a voice note: a person looks at it.
    if (!plain) return handOver()
    // The month's AI conversations are used up (the package's, and any pack bought): the AI
    // starts no new conversation, and the team answers this one.
    if (this.deps.aiUsage && !(await this.deps.aiUsage.canAnswer(organizationId, conversationId))) {
      return handOver()
    }

    const recent = await this.db.query<Row>(
      `select direction, sender, body, media_kind, created_at from biz_messages
       where conversation_id = $1 order by created_at desc limit ${HISTORY}`,
      [conversationId]
    )
    const history = recent.rows.reverse()
    // The last word is the company's already (two messages came together): nothing to add.
    if (history[history.length - 1]?.direction !== "in") return
    const since = this.now().getTime() - WINDOW_MS
    const today = await this.db.query<Row>(
      `select created_at from biz_messages where conversation_id = $1 and sender = 'ai'`,
      [conversationId]
    )
    const answered = today.rows.filter(
      (entry) => new Date(entry.created_at as string).getTime() >= since
    ).length
    if (answered >= AI_REPLIES_A_DAY) return handOver()

    // What the company's records say about this one person: by the number they write from, by
    // a number they proved theirs with a code, and by the potential customer the conversation is
    // tied to.
    const kinds = customerDataKinds(settings.rows[0].data_kinds)
    // A Madar One store's AI always reads the customer's own orders and bookings (it has no
    // choice of kinds); a Madar Business company says what its AI may read.
    const always = this.deps.customerData?.always
      ? await this.deps.customerData.always(organizationId).catch(() => false)
      : false
    const data = kinds.length > 0 || always ? (this.deps.customerData ?? null) : null
    const own = channelOf(row) === "whatsapp" ? String(row.contact_key) : null
    const proven =
      row.linked_phone &&
      row.linked_until &&
      new Date(row.linked_until as string).getTime() > this.now().getTime()
        ? String(row.linked_phone)
        : null
    const leadId = row.lead_id ? String(row.lead_id) : null
    let about: CustomerContext = data
      ? await data.context(organizationId, { phones: [own, proven], leadId }, kinds)
      : { known: false, text: "" }
    let identity: ReplyRequest["identity"] = about.known ? "known" : "none"
    if (data && !about.known && settings.rows[0].verify_other_number === true && this.deps.codes) {
      const said = String(history[history.length - 1]?.body ?? "")
      const step = await this.proveNumber(organizationId, row, said)
      if (step.reply) {
        const externalId = await this.deliver(organizationId, row, step.reply)
        await this.push(organizationId, conversationId, {
          direction: "out",
          sender: "ai",
          senderName: "المساعد الآلي",
          body: step.reply,
          externalId,
        })
        await this.db.query(
          `update biz_conversations set last_text = $3, last_message_at = $4
           where organization_id = $1 and id = $2`,
          [organizationId, conversationId, step.reply.slice(0, 300), this.now()]
        )
        if (step.handoff) await handOver()
        return
      }
      if (step.linked) {
        about = await data.context(organizationId, { phones: [own, step.linked], leadId }, kinds)
        identity = about.known ? "known" : "none"
      } else {
        identity = step.state
      }
    }

    const company = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    // The data sources the AI may ask by itself for this customer.
    const person = this.deps.sources
      ? await this.personOf(organizationId, row)
      : { phone: null, known: false }
    const sources = this.deps.sources
      ? (
          await this.deps.sources.forAi(organizationId).catch((error: unknown) => {
            console.error("business.inbox_sources_failed", error)
            return []
          })
        ).filter((source) => !source.knownOnly || person.known || about.known)
      : []
    const knowledge = await this.knowledgeFor(organizationId, history)
    const request: ReplyRequest = {
      knowledge: knowledge.text || undefined,
      ...styleOf(settings.rows[0]),
      customerData: about.text || undefined,
      identity,
      companyName: company.rows[0]?.name?.trim() || "المنشأة",
      businessInfo: String(settings.rows[0].business_info ?? ""),
      instructions: String(settings.rows[0].instructions ?? ""),
      // The name is for the first greeting: once the company has spoken, it isn't offered again.
      customerName:
        row.contact_name && !history.some((entry) => entry.direction === "out")
          ? String(row.contact_name)
          : null,
      history: history.map((entry) => ({
        from: entry.direction === "in" ? ("customer" as const) : ("company" as const),
        // A picture or a file reads to the AI as what it is; it cannot see inside.
        text:
          String(entry.body) || `[${KIND_WORD[String(entry.media_kind) as MediaKind] ?? "مرفق"}]`,
      })),
      waitingForPerson: waiting,
      waitingToldLately: waiting ? toldLately : undefined,
      channelName: CHANNEL_NAME[channelOf(row)],
    }
    let written = await writer.write(
      sources.length > 0
        ? {
            ...request,
            lookups: sources.map((source) => ({
              name: source.name,
              purpose: source.purpose,
              inputs: source.inputs,
            })),
          }
        : request
    )
    await this.deps.aiUsage?.record(organizationId, conversationId, "reply", written.usage ?? null)
    // The AI wants the company's system asked first: asked once, and the reply is written from
    // what came back.
    const wanted = written.lookup
      ? sources.find((source) => source.name === written.lookup?.name)
      : undefined
    if (wanted && written.lookup && this.deps.sources) {
      const result = await this.deps.sources
        .run(organizationId, wanted.id, written.lookup.values, {
          conversationId,
          phone: person.phone,
          channel: channelOf(row),
          by: "ai",
          known: person.known || about.known,
        })
        .catch((error: unknown) => {
          console.error("business.inbox_lookup_failed", error)
          return { outcome: "failed" as const, fields: [], detail: null }
        })
      written = await writer.write({
        ...request,
        lookupResult: { name: wanted.name, outcome: result.outcome, fields: result.fields },
      })
      await this.deps.aiUsage?.record(
        organizationId,
        conversationId,
        "reply",
        written.usage ?? null
      )
    }
    // A question nothing the assistant knows answers: kept for the company to answer once
    // (its knowledge page), so the next customer who asks it is answered.
    if (written.handoff && written.unanswered && this.deps.knowledge) {
      await this.deps.knowledge
        .recordGap(organizationId, conversationId, written.unanswered)
        .catch((error: unknown) => console.error("business.inbox_gap_failed", error))
    }
    // Already waiting and nothing the AI can answer: the customer was told a moment ago, so
    // not again. Told longer ago than that, they get one short line instead of silence.
    if (waiting && written.handoff && (toldLately || !written.reply)) return
    if (written.handoff && written.reply) {
      await this.db.query(
        `update biz_conversations set waiting_told_at = $3 where organization_id = $1 and id = $2`,
        [organizationId, conversationId, this.now()]
      )
    }
    // The AI asked for the registered number: the next number written here is checked.
    if (identity === "ask" && written.askedNumber && written.reply) {
      await this.db.query(
        `update biz_conversations set verify_asked_at = $3 where organization_id = $1 and id = $2`,
        [organizationId, conversationId, this.now()]
      )
    }
    if (written.reply) {
      const externalId = await this.deliver(organizationId, row, written.reply)
      await this.push(organizationId, conversationId, {
        direction: "out",
        sender: "ai",
        senderName: "المساعد الآلي",
        body: written.reply,
        externalId,
      })
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId, written.reply.slice(0, 300), this.now()]
      )
    }
    if (written.handoff) await handOver()
  }
}
