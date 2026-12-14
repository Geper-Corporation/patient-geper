// Speech to text for SOMA's microphone, and speech for text that cannot be recorded in advance (a patient's own summary),
// by a service of this site under /portal/soma/ (so only a signed-in patient reaches it). Neither goes anywhere else. Where
// that service does not exist, the microphone is not offered and the summary is only written.
import { api } from "./api-client";
import type { Character, Recording } from "./soma-voice";

export const speech = {
  status: (signal?: AbortSignal) => api<{ listening?: boolean }>("/portal/soma/status", { signal }),
  /** `audio`: a 16 kHz mono WAV, in base64. `lang`: the language of the conversation so far, so one borrowed word does not change it. */
  toText: (audio: string, lang: "en" | "hi" | "wake") => api<{ text: string }>("/portal/soma/listen", { method: "POST", body: { audio, lang }, timeoutMs: 60_000 }),
  /** What a question the rules did not recognise is asking for. A local model only picks from a fixed list; it writes nothing. */
  understand: (text: string) => api<{ intent: string }>("/portal/soma/understand", { method: "POST", body: { text }, timeoutMs: 20_000 }),
  /** A local model explains a test or a word in a few sentences, having read what is on the patient's page. */
  explain: (question: string, page: string, lang: "en" | "hi") => api<{ answer: string }>("/portal/soma/explain", { method: "POST", body: { question, page, lang }, timeoutMs: 60_000 }),
  /** One sentence in Ved's or Ira's voice. */
  toSpeech: (text: string, voice: Character) => api<Recording>("/portal/soma/speak", { method: "POST", body: { text, voice }, timeoutMs: 120_000 }),
};

// speech being made before its words are shown, until the face asks for it
const preparing = new Map<string, Promise<Recording>>();

/** Starts making a sentence's voice, and waits (at most 8 s) so the words and the voice can start together. */
export async function prepareVoice(text: string, voice: Character): Promise<void> {
  const made = speech.toSpeech(text, voice);
  preparing.set(`${voice}:${text}`, made);
  await Promise.race([made.catch(() => null), new Promise((done) => setTimeout(done, 8000))]);
}

export function voiceFor(text: string, voice: Character): Promise<Recording> {
  const key = `${voice}:${text}`;
  const made = preparing.get(key);
  preparing.delete(key);
  return made ?? speech.toSpeech(text, voice);
}

/**
 * Makes the voice for every sentence ahead of time, one after another, so the next is ready when the one playing ends.
 * Made only as each was needed, there was a silence of some seconds between sentences. `stopped`: nobody is listening.
 */
export function madeAhead<T>(sentences: string[], make: (sentence: string) => Promise<T>, stopped: () => boolean): Array<Promise<T | null>> {
  let before: Promise<unknown> = Promise.resolve();
  return sentences.map((sentence) => {
    const made = before.then(() => (stopped() ? null : make(sentence)));
    before = made.catch(() => {});
    return made;
  });
}
