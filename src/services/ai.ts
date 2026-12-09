import type { Env, AppSettings, StoredMessage } from "../types";

export interface AiResult {
  reply: string;
  isLead: boolean;
  leadSummary: string;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  error?: { message?: string };
}

export async function generateReply(
  env: Env,
  settings: AppSettings,
  history: StoredMessage[],
  latestText: string
): Promise<AiResult> {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured");

  const base = (env.OPENAI_BASE_URL || "https://api.openai.com").replace(/\/+$/, "");
  const model = env.OPENAI_MODEL || "gpt-4o-mini";
  const transcript = history.map(m => ({
    role: m.direction === "in" ? "user" : "assistant",
    content: m.text
  }));
  // The current message is already included in the persisted history.
  const messages = [
    {
      role: "system",
      content: settings.system_prompt + "\n\n" +
        "Верни только JSON: { \"reply\": string, \"is_lead\": boolean, \"lead_summary\": string }. " +
        "is_lead=true только если клиент явно оставил контактные данные, подтвердил намерение купить/заказать или попросил оформить заказ. " +
        "Не считай обычный интерес лидом. Не придумывай факты. Ответ клиенту — на языке клиента."
    },
    ...transcript.slice(-10).map(m => ({ role: m.role, content: m.content }))
  ];

  const response = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ model, messages, temperature: 0.4 })
  });

  const data = await response.json() as ChatCompletionResponse;
  if (!response.ok) throw new Error(data.error?.message || `LLM HTTP ${response.status}`);
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("LLM returned an empty completion");

  const parsed = parseJson(content);
  if (parsed && typeof parsed.reply === "string") {
    return {
      reply: parsed.reply.slice(0, 4000),
      isLead: parsed.is_lead === true,
      leadSummary: typeof parsed.lead_summary === "string" ? parsed.lead_summary.slice(0, 1000) : latestText.slice(0, 500)
    };
  }
  // Graceful fallback for providers that ignore the JSON instruction.
  return { reply: content.slice(0, 4000), isLead: false, leadSummary: "" };
}

function parseJson(content: string): Record<string, unknown> | null {
  try {
    return JSON.parse(content) as Record<string, unknown>;
  } catch {
    const first = content.indexOf("{");
    const last = content.lastIndexOf("}");
    if (first < 0 || last <= first) return null;
    try {
      return JSON.parse(content.slice(first, last + 1)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}
