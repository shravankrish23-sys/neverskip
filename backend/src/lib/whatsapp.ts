export interface WhatsAppSendResult {
  ok: boolean;
  messageId: string | null;
  error?: string;
  status?: number;
}

interface MetaMessagesResponse {
  messages?: Array<{ id?: string }>;
  error?: { message?: string };
}

async function postWhatsAppPayload(
  token: string,
  phoneId: string,
  apiVersion: string,
  payload: Record<string, unknown>
): Promise<WhatsAppSendResult> {
  const url = `https://graph.facebook.com/${apiVersion}/${phoneId}/messages`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as MetaMessagesResponse;

  if (!response.ok) {
    return {
      ok: false,
      messageId: null,
      status: response.status,
      error: data.error?.message ?? `WhatsApp API error (${response.status})`,
    };
  }

  return {
    ok: true,
    messageId: data.messages?.[0]?.id ?? null,
    status: response.status,
  };
}

export async function sendWhatsAppTemplate(params: {
  token: string;
  phoneId: string;
  apiVersion: string;
  to: string;
  templateName: string;
  languageCode: string;
  customVariable?: string | null;
}): Promise<WhatsAppSendResult> {
  const template: Record<string, unknown> = {
    name: params.templateName,
    language: { code: params.languageCode || "en" },
  };

  if (params.customVariable && params.customVariable.trim() !== "") {
    template.components = [
      {
        type: "body",
        parameters: [{ type: "text", text: params.customVariable.trim() }],
      },
    ];
  }

  return postWhatsAppPayload(params.token, params.phoneId, params.apiVersion, {
    messaging_product: "whatsapp",
    to: params.to.replace(/^\+/, ""),
    type: "template",
    template,
  });
}

export async function sendWhatsAppText(params: {
  token: string;
  phoneId: string;
  apiVersion: string;
  to: string;
  body: string;
}): Promise<WhatsAppSendResult> {
  return postWhatsAppPayload(params.token, params.phoneId, params.apiVersion, {
    messaging_product: "whatsapp",
    to: params.to.replace(/^\+/, ""),
    type: "text",
    text: { body: params.body },
  });
}
