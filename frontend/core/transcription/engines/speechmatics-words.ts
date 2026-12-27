/**
 * A stored Speechmatics result → our words. Speechmatics lists words and
 * punctuation marks apart, and says which side a mark is written against.
 * Pure: the stored result comes in as text.
 */

import { SpeechmaticsTranscriptSchema } from "@/contracts/speechmatics";
import type { NormalizedWord } from "@/core/transcript/segment-builder";
import { isSentenceBoundary } from "@/core/transcript/text-utils";
import type { EngineWords } from "./types";
import { plainWordText, speakerNumberer } from "./word-text";

const toMs = (seconds: number) => Math.round(seconds * 1000);

/** What it calls a word whose speaker it can't tell, and every word when it wasn't asked to. */
const NO_SPEAKER = "UU";

/**
 * Parse a stored Speechmatics result and return its words. Speaker labels
 * become 0, 1… in the order they first speak. Refuses a result that is not
 * Speechmatics' shape.
 */
export function speechmaticsResultToWords(rawJson: string): EngineWords {
    const parsed = SpeechmaticsTranscriptSchema.safeParse(JSON.parse(rawJson));
    if (!parsed.success) {
        throw new Error(`Invalid Speechmatics result structure: ${parsed.error.issues[0]?.message ?? "Invalid input"}`);
    }
    const { metadata, results } = parsed.data;
    const { word_delimiter = " ", per_language_word_delimiters = {} } = metadata.language_pack_info ?? {};
    const speakerNumber = speakerNumberer();
    const words: NormalizedWord[] = [];
    // Marks written against the word still to come, and whether that word is
    // written straight after the last one, as after a hyphen.
    let opening = "";
    let joined = false;

    for (const { type, start_time, end_time, attaches_to = "previous", is_eos, alternatives: [said] } of results) {
        const content = said.content.trim();
        if (content === "") continue;
        const last = words.at(-1);
        const delimiter = (said.language && per_language_word_delimiters[said.language]) ?? word_delimiter;

        if (type === "punctuation") {
            if (!last || attaches_to === "next") {
                opening += content;
                continue;
            }
            last.punctuatedText += attaches_to === "none" ? delimiter + content : content;
            // A closing quote after the full stop doesn't undo it.
            last.sentenceEnd ||= is_eos ?? isSentenceBoundary(content);
            joined = attaches_to === "both";
            continue;
        }
        // Anything else it may list, such as a sound, has no words in it.
        if (type !== "word" && type !== "entity") continue;

        words.push({
            ...(last && (joined || delimiter === "") ? { joinsPrevious: true } : {}),
            text: plainWordText(content),
            punctuatedText: opening + content,
            startMs: toMs(start_time),
            endMs: toMs(end_time),
            confidence: said.confidence ?? null,
            speaker: speakerNumber(said.speaker === NO_SPEAKER ? null : said.speaker),
            speakerConfidence: null,
            paragraphIndex: null,
            sentenceEnd: false,
        });
        opening = "";
        joined = false;
    }

    // An opening mark with no word after it.
    const end = words.at(-1);
    if (end) end.punctuatedText += opening;

    // It gives no plain text of its own, so without words there is none.
    return { words, fallbackText: "", model: metadata.transcription_config?.model ?? null };
}
