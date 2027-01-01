import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';
import type { AgentTurnInput } from '../../src/agent-core/protocol/types.ts';
import {
  normalizeAgentTurnOutput,
  stripJsonFences,
} from '../../src/agent-core/protocol/validate.ts';

export const config: Config = {
  path: '/api/agent-turn',
  method: 'POST',
  rateLimit: {
    action: 'rate_limit',
    aggregateBy: ['ip', 'domain'],
    windowSize: 60,
    windowLimit: 20,
  },
};

export interface MultimodalPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface AgentTurnDeps {
  hasGatewayEnv?: () => boolean;
  model?: string;
  generateJson?: (args: {
    model: string;
    systemInstruction: string;
    parts: MultimodalPart[];
  }) => Promise<string>;
}

const DATA_URL_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/;

function buildMultimodalParts(body: AgentTurnInput): MultimodalPart[] {
  const recentHistory = (body.session?.messages ?? [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'Mentor'}: ${m.text}`)
    .join('\n');

  const promptText = [
    recentHistory ? `[Recent Conversation]\n${recentHistory}\n` : '',
    `[Current User Input]\n${body.userText}`,
    body.selectedOptionId ? `\n[Selected Option ID]: ${body.selectedOptionId}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const parts: MultimodalPart[] = [{ text: promptText }];

  if (body.image?.dataUrl) {
    const match = body.image.dataUrl.match(DATA_URL_REGEX);
    if (match) {
      parts.push({
        inlineData: {
          mimeType: match[1],
          data: match[2],
        },
      });
    }
  }

  return parts;
}

export async function handleAgentTurn(
  req: Request,
  deps?: AgentTurnDeps,
): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const hasGatewayEnv =
    deps?.hasGatewayEnv ??
    (() => Boolean(process.env.GOOGLE_GEMINI_BASE_URL || process.env.GEMINI_API_KEY));

  if (!hasGatewayEnv()) {
    return Response.json(
      {
        code: 'AI_GATEWAY_INACTIVE',
        error: 'Netlify AI Gateway is not active yet. Deploy to production once to activate.',
      },
      { status: 503 },
    );
  }

  let body: AgentTurnInput;
  try {
    body = (await req.json()) as AgentTurnInput;
  } catch {
    return Response.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  if (!body?.userText || !body?.profile || !body?.session) {
    return Response.json(
      { error: 'Missing required fields: userText, profile, session' },
      { status: 400 },
    );
  }

  const model = deps?.model ?? process.env.DEEPDIVE_MODEL ?? 'gemini-3-flash-preview';
  const parts = buildMultimodalParts(body);

  try {
    const rawText = deps?.generateJson
      ? await deps.generateJson({
          model,
          systemInstruction: body.systemPrompt,
          parts,
        })
      : await (async () => {
          // Official SDK with zero args automatically uses Netlify AI Gateway injected env vars.
          const ai = new GoogleGenAI({});
          const response = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              systemInstruction: body.systemPrompt,
              responseMimeType: 'application/json',
              temperature: 0.7,
            },
          });
          return response.text ?? '{}';
        })();

    const parsed = JSON.parse(stripJsonFences(rawText)) as unknown;
    const normalized = normalizeAgentTurnOutput(
      parsed,
      body.targetMove,
      body.session.title || body.userText,
      body.profile.agePreset,
    );

    return Response.json({
      ...normalized,
      _meta: {
        provider: 'netlify-ai-gateway',
        model,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown generation error';
    return Response.json(
      { code: 'GENERATION_FAILED', error: message },
      { status: 502 },
    );
  }
}

export default async (req: Request, _context: Context): Promise<Response> => {
  return handleAgentTurn(req);
};
