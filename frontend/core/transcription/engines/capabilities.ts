/**
 * What each transcription engine can do with the options in
 * contracts/transcription-options.ts. Pure data, safe in the browser: the
 * capture dialog reads it as much as the pipeline does.
 */

import {
    DEFAULT_TRANSCRIPTION_OPTIONS,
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
import { formatLabel, isFormat } from "@/core/media/formats";

/** What a person picks: an engine, meaning its main model, or one of the other models. */
export type EngineChoice = TranscriptionEngine | TranscriptionModel;

type ChosenEngine = Pick<TranscriptionOptions, "engine" | "model">;
type ChosenLanguage = Pick<TranscriptionOptions, "engine" | "model" | "language">;

/** The choices in the order they are listed: each engine, then its other models. */
export const ENGINE_CHOICES: readonly EngineChoice[] = [
    "deepgram", "nova-3-medical", "nova-3-pharma", "whisper-large", "soniox", "assemblyai", "universal-2", "elevenlabs",
    "speechmatics", "melia-1",
];

/** What an engine asks of a single key term: one that breaks a rule makes it refuse the whole request. */
export interface KeyTermRules {
    maxWords?: number;
    maxCharacters?: number;
    /** The longest any one word in it may be. */
    maxWordCharacters?: number;
    /** Characters it refuses. */
    forbidden?: string;
}

export interface EngineCapabilities {
    /** Languages offered with it. A choice falls back to English, or to the first where it lacks that. */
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
    /** Not offered for recordings made in the browser, whatever format the browser records in. */
    uploadsOnly?: true;
    /** The kinds of file it reads, by ffprobe's names; left out when it reads all we take. */
    acceptedFormats?: readonly string[];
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

const SPEECHMATICS: EngineCapabilities = {
    // Only Melia follows several languages.
    languages: allBut("multi"),
    speakers: true,
    keyTermLanguages: TRANSCRIPTION_LANGUAGES,
    maxKeyTermWords: null,
    fillerWordLanguages: allBut("multi", "ja"),
    // In Japanese it left them in when asked to drop them.
    fillerWordsAlwaysKeptLanguages: ["ja"],
    // It only marks swear words, and in three languages.
    profanityLanguages: [],
    maxDurationSeconds: null,
    uploadsOnly: true,
    // Its own list, which says nothing else is supported. It refuses a WebM as
    // browsers record it, with no length inside.
    acceptedFormats: ["wav", "mp3", "aac", "ogg", "mpeg", "amr", "mp4", "flac"],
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
    speechmatics: SPEECHMATICS,
    "melia-1": {
        ...SPEECHMATICS,
        languages: ["multi"],
        // Over this it refuses the whole request.
        keyTermRules: { maxWordCharacters: 32 },
        // It never writes them, whatever it is asked.
        fillerWordLanguages: [],
        fillerWordsAlwaysKeptLanguages: [],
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

/** This language with that choice, or where it can't follow it, English or else what it can. */
export function languageForChoice(choice: EngineChoice, language: TranscriptionLanguage): TranscriptionLanguage {
    const { languages } = ENGINE_CAPABILITIES[choice];
    return [language, "en" as const].find((wanted) => languages.includes(wanted)) ?? languages[0];
}

/** The options with this engine or model instead, in a language it can follow. */
export function withChoice(options: TranscriptionOptions, choice: EngineChoice): TranscriptionOptions {
    return { ...options, ...engineOfChoice(choice), language: languageForChoice(choice, options.language) };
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
    speechmatics: { enhanced: "Enhanced" },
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

/** Whether a recording made in the browser can be transcribed with it. */
export function canRecordWith(options: ChosenEngine): boolean {
    return !capabilitiesOf(options).uploadsOnly;
}

/** Why a recording made in the browser can't be transcribed with this; null when it can. */
export function recordingRefusal(options: ChosenEngine): string | null {
    return canRecordWith(options) ? null : `${choiceLabel(engineChoice(options))} is for uploads only. Choose another engine to record.`;
}

/**
 * The options a recording starts with: these, unless their engine takes only
 * uploads. Then the ones last recorded with, or these with the default engine.
 */
export function optionsForRecording(options: TranscriptionOptions, lastRecorded: TranscriptionOptions | null): TranscriptionOptions {
    if (canRecordWith(options)) return options;
    if (lastRecorded && canRecordWith(lastRecorded)) return lastRecorded;
    return withChoice(options, DEFAULT_TRANSCRIPTION_OPTIONS.engine);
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
// Counted as ElevenLabs and Speechmatics do: an emoji is one character.
const charactersIn = (text: string) => [...text].length;

function keepsTo({ maxWords, maxCharacters, maxWordCharacters, forbidden }: KeyTermRules, term: string): boolean {
    const words = term.trim().split(/\s+/);
    return words.length <= (maxWords ?? Infinity)
        // Any run of spaces is one character.
        && charactersIn(words.join(" ")) <= (maxCharacters ?? Infinity)
        && words.every((word) => charactersIn(word) <= (maxWordCharacters ?? Infinity))
        && ![...(forbidden ?? "")].some((character) => term.includes(character));
}

/** The key terms the engine is given: every one it takes, or the first ones that fit. */
export function keyTermsUsed(options: ChosenLanguage, keyTerms: readonly string[]): string[] {
    if (!keyTermsApply(options)) return [];
    const { maxKeyTermWords, keyTermRules } = capabilitiesOf(options);
    const taken = keyTerms.filter((term) => !keyTermRules || keepsTo(keyTermRules, term));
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

/** What media preparation found out about a file; null for what it couldn't tell. */
interface FileFacts {
    durationSeconds: number | null;
    /** ffprobe's name for its kind. */
    formatName: string | null;
}

const takesLength = ({ maxDurationSeconds: limit }: EngineCapabilities, { durationSeconds }: FileFacts) =>
    limit === null || durationSeconds === null || durationSeconds <= limit;

const takesFormat = ({ acceptedFormats }: EngineCapabilities, { formatName }: FileFacts) =>
    !acceptedFormats || formatName === null || isFormat(formatName, acceptedFormats);

/**
 * What would take this file in this language, for one whose own engine can't:
 * of each engine, its first such model. A transcript's engine is fixed, so
 * another one means uploading again.
 */
function adviceForAnother({ language }: ChosenLanguage, file: FileFacts): string {
    const others = TRANSCRIPTION_ENGINES
        .map((engine) => ENGINE_CHOICES.find((choice) => {
            const capabilities = ENGINE_CAPABILITIES[choice];
            return engineOfChoice(choice).engine === engine && capabilities.languages.includes(language)
                && takesLength(capabilities, file) && takesFormat(capabilities, file);
        }))
        .filter((choice) => choice !== undefined)
        .map(choiceLabel);
    return others.length > 0 ? ` Upload it again and choose ${orList.format(others)}.` : "";
}

/**
 * Why this engine can't read this kind of file, for the person who chose it;
 * null when it can, or when the kind isn't known.
 */
export function engineFormatRefusal(options: ChosenLanguage, file: FileFacts): string | null {
    if (file.formatName === null || takesFormat(capabilitiesOf(options), file)) return null;
    return `${TRANSCRIPTION_ENGINE_BRANDS[options.engine]} can't read ${formatLabel(file.formatName)}.${adviceForAnother(options, file)}`;
}

/**
 * Why this engine can't take audio this long, for the person who chose it; null
 * when it can (or the engine sets no limit).
 */
export function engineLengthRefusal(options: ChosenLanguage, file: FileFacts): string | null {
    const { durationSeconds } = file;
    const limit = capabilitiesOf(options).maxDurationSeconds;
    if (limit === null || durationSeconds === null || durationSeconds <= limit) return null;
    // The file's length rounds up, so it never reads as no longer than the limit.
    return `${choiceLabel(engineChoice(options))} accepts audio up to ${formatLength(limit / 60)}; this file is ${formatLength(Math.ceil(durationSeconds / 60))}.${adviceForAnother(options, file)}`;
}
