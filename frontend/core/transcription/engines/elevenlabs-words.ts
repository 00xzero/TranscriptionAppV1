/**
 * A stored ElevenLabs result → our words. ElevenLabs lists each word and each
 * space between two, so two words with no space listed between them were
 * written together (Japanese comes one character at a time). Pure: the stored
 * result comes in as text.
 */

import { ElevenLabsTranscriptSchema } from "@/contracts/elevenlabs";
import type { NormalizedWord } from "@/core/transcript/segment-builder";
import { isSentenceBoundary } from "@/core/transcript/text-utils";
import type { EngineWords } from "./types";
import { plainWordText, speakerNumberer } from "./word-text";

const toMs = (seconds: number) => Math.round(seconds * 1000);

/**
 * Parse a stored ElevenLabs result and return its words. Speaker labels become
 * 0, 1… in the order they first speak; without speakers asked for, words have
 * none. Sounds such as (laughter) are left out. Refuses a result that is not
 * ElevenLabs' shape.
 */
export function elevenlabsResultToWords(rawJson: string): EngineWords {
    const parsed = ElevenLabsTranscriptSchema.safeParse(JSON.parse(rawJson));
    if (!parsed.success) {
        throw new Error(`Invalid ElevenLabs result structure: ${parsed.error.issues[0]?.message ?? "Invalid input"}`);
    }
    const speakerNumber = speakerNumberer();
    const words: NormalizedWord[] = [];
    let spaced = true;

    for (const { type, text, start, end, speaker_id, logprob } of parsed.data.words) {
        const punctuatedText = text.trim();
        if (type !== "word" || punctuatedText === "") {
            spaced = true;
            continue;
        }
        // A word without a time of its own is put where the last one ended.
        const startMs = start == null ? words.at(-1)?.endMs ?? 0 : toMs(start);
        words.push({
            ...(spaced ? {} : { joinsPrevious: true }),
            text: plainWordText(punctuatedText),
            punctuatedText,
            startMs,
            endMs: end == null ? startMs : toMs(end),
            confidence: Math.exp(logprob),
            speaker: speakerNumber(speaker_id),
            speakerConfidence: null,
            paragraphIndex: null,
            sentenceEnd: isSentenceBoundary(punctuatedText),
        });
        spaced = false;
    }

    // ElevenLabs doesn't say which model made it.
    return { words, fallbackText: parsed.data.text, model: null };
}
