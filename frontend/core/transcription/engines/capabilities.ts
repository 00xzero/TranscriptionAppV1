/**
 * What each transcription engine can do with the options in
 * contracts/transcription-options.ts. Pure data, safe in the browser: the
 * capture dialog reads it as much as the pipeline does.
 */

import {
    TRANSCRIPTION_ENGINES,
    TRANSCRIPTION_ENGINE_BRANDS,
    TRANSCRIPTION_ENGINE_LABELS,
    TRANSCRIPTION_LANGUAGES,
    TRANSCRIPTION_MODELS,
    TRANSCRIPTION_MODEL_ENGINES,
    TRANSCRIPTION_MODEL_NAMES,
    type TranscriptionEngine,
    type TranscriptionLanguage,
    type TranscriptionModel,
    type TranscriptionOptions,
} from "@/contracts/transcription-options";

/** What a person picks: an engine, meaning its main model, or one of the other models. */
export type EngineChoice = TranscriptionEngine | TranscriptionModel;

type ChosenEngine = Pick<TranscriptionOptions, "engine" | "model">;
type ChosenLanguage = Pick<TranscriptionOptions, "engine" | "model" | "language">;

/** The choices in the order they are listed: each engine, then its other models. */
export const ENGINE_CHOICES: readonly EngineChoice[] = [
    "deepgram", "nova-3-medical", "nova-3-pharma", "whisper-large", "soniox", "assemblyai", "universal-2", "elevenlabs",
];

/** What an engine asks of a single key term: one that breaks a rule makes it refuse the whole request. */
export interface KeyTermRules {
    maxWords: number;
    maxCharacters: number;
    /** Characters it refuses. */
    forbidden: string;
}

export interface EngineCapabilities {
    /** Languages offered with it. Always English, which a choice falls back to. */
    languages: readonly TranscriptionLanguage[];
    /** Whether it tells speakers apart. */
    speakers: boolean;
    /** Languages in which it can be given key terms. */
    keyTermLanguages: readonly TranscriptionLanguage[];
    /** How many words its key terms may have in all, or null when we hold it to no such limit. */
    maxKeyTermWords: number | null;
    /** What each key term must keep to beyond our own limits; left out when there is nothing. */
    keyTermRules?: KeyTermRules;
    /** Languages in which keeping "um" and "uh" is the person's choice. */
    fillerWordLanguages: readonly TranscriptionLanguage[];
    /** Languages in which the engine keeps "um" and "uh" whatever it is asked. */
    fillerWordsAlwaysKeptLanguages: readonly TranscriptionLanguage[];
    /** Languages in which the engine can mask swear words. */
    profanityLanguages: readonly TranscriptionLanguage[];
    /** The longest audio the engine accepts, or null for no limit of its own. */
    maxDurationSeconds: number | null;
}

const allBut = (...left: TranscriptionLanguage[]) => TRANSCRIPTION_LANGUAGES.filter((language) => !left.includes(language));

const NOVA_3: EngineCapabilities = {
    languages: TRANSCRIPTION_LANGUAGES,
    speakers: true,
    keyTermLanguages: TRANSCRIPTION_LANGUAGES,
    maxKeyTermWords: null,
    // Nova-3 keeps filler words only in English.
    fillerWordLanguages: ["en"],
    fillerWordsAlwaysKeptLanguages: [],
    profanityLanguages: TRANSCRIPTION_LANGUAGES,
    maxDurationSeconds: null,
};

const ASSEMBLYAI: EngineCapabilities = {
    languages: TRANSCRIPTION_LANGUAGES,
    speakers: true,
    keyTermLanguages: TRANSCRIPTION_LANGUAGES,
    maxKeyTermWords: null,
    fillerWordLanguages: [],
    // STT-3.7 drops only most of them when asked to, so it is always asked to
    // keep them rather than offer a switch that half works.
    fillerWordsAlwaysKeptLanguages: TRANSCRIPTION_LANGUAGES,
    // AssemblyAI refuses profanity masking for Russian.
    profanityLanguages: allBut("ru"),
    // Ten hours per file.
    maxDurationSeconds: 10 * 3600,
};

export const ENGINE_CAPABILITIES: Record<EngineChoice, EngineCapabilities> = {
    deepgram: NOVA_3,
    // Deepgram refuses any other language for these two.
    "nova-3-medical": { ...NOVA_3, languages: ["en", "multi"] },
    "nova-3-pharma": { ...NOVA_3, languages: ["en"] },
    "whisper-large": {
        languages: allBut("multi"),
        // Deepgram takes the request, then gives everyone the same speaker.
        speakers: false,
        // Key terms are refused; masking is accepted and does nothing.
        keyTermLanguages: [],
        maxKeyTermWords: null,
        fillerWordLanguages: [],
        fillerWordsAlwaysKeptLanguages: [],
        profanityLanguages: [],
        maxDurationSeconds: null,
    },
    soniox: {
        languages: TRANSCRIPTION_LANGUAGES,
        speakers: true,
        keyTermLanguages: TRANSCRIPTION_LANGUAGES,
        maxKeyTermWords: null,
        // Soniox has no setting for either.
        fillerWordLanguages: [],
        fillerWordsAlwaysKeptLanguages: [],
        profanityLanguages: [],
        // Five hours per file, a limit Soniox does not raise.
        maxDurationSeconds: 300 * 60,
    },
    assemblyai: ASSEMBLYAI,
    "universal-2": {
        ...ASSEMBLYAI,
        // It follows at most two languages at once. Japanese asked of it is
        // quietly made with another model.
        languages: allBut("multi", "ja"),
        // AssemblyAI refuses key terms for it in any other language.
        keyTermLanguages: ["en"],
        // Over this it refuses the whole request.
        maxKeyTermWords: 200,
        fillerWordLanguages: ["en"],
        fillerWordsAlwaysKeptLanguages: [],
    },
    elevenlabs: {
        languages: TRANSCRIPTION_LANGUAGES,
        speakers: true,
        keyTermLanguages: TRANSCRIPTION_LANGUAGES,
        maxKeyTermWords: null,
        keyTermRules: { maxWords: 5, maxCharacters: 50, forbidden: "<>{}[]\\" },
        fillerWordLanguages: allBut("ja"),
        // In Japanese it drops only some of them when asked to.
        fillerWordsAlwaysKeptLanguages: ["ja"],
        // It would write labels such as {VERY_OFFENSIVE_LANGUAGE_0} in their place.
        profanityLanguages: [],
        // Fifteen hours per file.
        maxDurationSeconds: 15 * 3600,
    },
};

/** The choice these options stand for. */
export function engineChoice({ engine, model }: ChosenEngine): EngineChoice {
    return model ?? engine;
}

function isModel(choice: EngineChoice): choice is TranscriptionModel {
    return choice in TRANSCRIPTION_MODEL_ENGINES;
}

/** The engine and model a choice stands for. */
export function engineOfChoice(choice: EngineChoice): ChosenEngine {
    return isModel(choice)
        ? { engine: TRANSCRIPTION_MODEL_ENGINES[choice], model: choice }
        : { engine: choice, model: undefined };
}

/** This language with that choice, or English where it can't follow it. */
export function languageForChoice(choice: EngineChoice, language: TranscriptionLanguage): TranscriptionLanguage {
    return ENGINE_CAPABILITIES[choice].languages.includes(language) ? language : "en";
}

export function choiceLabel(choice: EngineChoice): string {
    return isModel(choice)
        ? `${TRANSCRIPTION_ENGINE_BRANDS[TRANSCRIPTION_MODEL_ENGINES[choice]]} ${TRANSCRIPTION_MODEL_NAMES[choice]}`
        : TRANSCRIPTION_ENGINE_LABELS[choice];
}

/** What to call it in a sentence: "Not available with Soniox". */
export function choiceName(choice: EngineChoice): string {
    return isModel(choice) ? TRANSCRIPTION_MODEL_NAMES[choice] : TRANSCRIPTION_ENGINE_BRANDS[choice];
}

export function capabilitiesOf(options: ChosenEngine): EngineCapabilities {
    return ENGINE_CAPABILITIES[engineChoice(options)];
}

// Main models by the name an engine reports, and the one shown after its brand:
// today's, and earlier ones that finished transcripts were made with.
const ENGINE_MODEL_NAMES: Partial<Record<TranscriptionEngine, Record<string, string>>> = {
    soniox: { "stt-async-v6": "v6", "stt-async-v5": "v5" },
    assemblyai: { "assemblyai-stt-3-7": "STT-3.7", "universal-3-5-pro": "Universal-3.5 Pro" },
};

/**
 * How a transcript names its engine: the model that really made it, or was
 * chosen, when we know its name, otherwise the engine's main one.
 */
export function engineLabel(engine: TranscriptionEngine, model?: string | null): string {
    const offered = TRANSCRIPTION_MODELS.find((name) => name === model && TRANSCRIPTION_MODEL_ENGINES[name] === engine);
    if (offered) return choiceLabel(offered);
    const name = model ? ENGINE_MODEL_NAMES[engine]?.[model] : undefined;
    return name ? `${TRANSCRIPTION_ENGINE_BRANDS[engine]} ${name}` : TRANSCRIPTION_ENGINE_LABELS[engine];
}

/** Whether speakers can be told apart. */
export function speakersApply(options: ChosenEngine): boolean {
    return capabilitiesOf(options).speakers;
}

/** Whether key terms are any use in this language. */
export function keyTermsApply(options: ChosenLanguage): boolean {
    return capabilitiesOf(options).keyTermLanguages.includes(options.language);
}

const wordsIn = (term: string) => term.trim().split(/\s+/).length;

function keepsTo(rules: KeyTermRules | undefined, term: string): boolean {
    // Counted as ElevenLabs does: an emoji is one character, and so is any run of spaces.
    const characters = [...term.trim().replace(/\s+/g, " ")].length;
    return !rules || (
        wordsIn(term) <= rules.maxWords
        && characters <= rules.maxCharacters
        && ![...rules.forbidden].some((character) => term.includes(character))
    );
}

/** The key terms the engine is given: every one it takes, or the first ones that fit. */
export function keyTermsUsed(options: ChosenLanguage, keyTerms: readonly string[]): string[] {
    if (!keyTermsApply(options)) return [];
    const { maxKeyTermWords, keyTermRules } = capabilitiesOf(options);
    const taken = keyTerms.filter((term) => keepsTo(keyTermRules, term));
    const limit = maxKeyTermWords ?? Infinity;
    let words = 0;
    const firstOver = taken.findIndex((term) => (words += wordsIn(term)) > limit);
    return firstOver === -1 ? taken : taken.slice(0, firstOver);
}

/** Whether the engine can mask swear words in this language. */
export function profanityMaskingApplies(options: ChosenLanguage): boolean {
    return capabilitiesOf(options).profanityLanguages.includes(options.language);
}

/** Whether keeping "um" and "uh" is the person's choice with this engine and language. */
export function fillerWordsApply(options: ChosenLanguage): boolean {
    return capabilitiesOf(options).fillerWordLanguages.includes(options.language);
}

/** Whether the engine keeps "um" and "uh" in this language whatever it is asked. */
export function fillerWordsAlwaysKept(options: ChosenLanguage): boolean {
    return capabilitiesOf(options).fillerWordsAlwaysKeptLanguages.includes(options.language);
}

/** Whether the transcript is recorded as telling speakers apart: only where the engine can. */
export function storedDetectSpeakers(options: TranscriptionOptions): boolean {
    return options.detect_speakers && speakersApply(options);
}

/**
 * Whether the transcript is recorded as keeping "um" and "uh": what the engine
 * will really do, whatever the switch was left at.
 */
export function storedFillerWords(options: TranscriptionOptions): boolean {
    return fillerWordsAlwaysKept(options) || (options.keep_filler_words && fillerWordsApply(options));
}

/** Whether the transcript is recorded as masking swear words: only where the engine can. */
export function storedProfanityMasking(options: TranscriptionOptions): boolean {
    return options.mask_profanity && profanityMaskingApplies(options);
}

const orList = new Intl.ListFormat("en-GB", { type: "disjunction" });

function formatLength(totalMinutes: number): string {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes} min`;
    return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

/**
 * Why this engine can't take audio this long, for the person who chose it; null
 * when it can (or the engine sets no limit).
 */
export function engineLengthRefusal(options: ChosenEngine, durationSeconds: number): string | null {
    const limit = capabilitiesOf(options).maxDurationSeconds;
    if (limit === null || durationSeconds <= limit) return null;
    // A transcript's engine is fixed, so another one means uploading again.
    const others = TRANSCRIPTION_ENGINES.filter((other) => {
        const otherLimit = ENGINE_CAPABILITIES[other].maxDurationSeconds;
        return otherLimit === null || durationSeconds <= otherLimit;
    }).map((other) => TRANSCRIPTION_ENGINE_LABELS[other]);
    const advice = others.length > 0 ? ` Upload it again and choose ${orList.format(others)}.` : "";
    // The file's length rounds up, so it never reads as no longer than the limit.
    return `${choiceLabel(engineChoice(options))} accepts audio up to ${formatLength(limit / 60)}; this file is ${formatLength(Math.ceil(durationSeconds / 60))}.${advice}`;
}
