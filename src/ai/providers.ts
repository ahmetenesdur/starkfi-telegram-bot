import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import type { Provider } from "../session/types.js";

export function createModel(provider: Provider, apiKey: string, modelName: string): LanguageModel {
	switch (provider) {
		case "openai":
			return createOpenAI({ apiKey })(modelName);
		case "claude":
			return createAnthropic({ apiKey })(modelName);
		case "gemini":
			return createGoogle({ apiKey })(modelName);
		default:
			throw new Error("Unsupported AI provider. Use /setup to choose a valid provider.");
	}
}
