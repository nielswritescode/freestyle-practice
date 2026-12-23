(function () {
  // ---- state ----
  function tieredWords(wordsData) {
    const words = wordsData.map(([w]) => w);
    const byTier = { easy: [], intermediate: [], complex: [] };
    for (const [w, tier] of wordsData) {
      if (byTier[tier]) byTier[tier].push(w);
    }
    return { words, byTier };
  }
  const LANGS = {
    en: { ...tieredWords(WORDS_DATA), getKey: buildDecoder(CMU_DATA) },
    nl: { ...tieredWords(WORDS_DATA_NL), getKey: buildDecoderNL(WORDS_DATA_NL) },
    de: { ...tieredWords(WORDS_DATA_DE), getKey: buildDecoderDE(WORDS_DATA_DE) },
    fr: { ...tieredWords(WORDS_DATA_FR), getKey: buildDecoderFR(WORDS_DATA_FR) },
    es: { ...tieredWords(WORDS_DATA_ES), getKey: buildDecoderES(WORDS_DATA_ES) },
    it: { ...tieredWords(WORDS_DATA_IT), getKey: buildDecoderIT(WORDS_DATA_IT) },
    cs: { ...tieredWords(WORDS_DATA_CS), getKey: buildDecoderCS(WORDS_DATA_CS) },
  };

  // Per-language UI strings and built-in library size, keyed the same as
  // LANGS. English ships an ~11,000-word library (12,000 curated words,
  // minus 908 with no data/wordnet-data.js entry — see words-data.js);
  // Dutch ships the full 12,000. German/French/Spanish ship a lighter
  // 3,000-word one (frequency-ranked, real IPA rhymes, no hand-curated
  // rhyme-family balancing — see data/words-data-{de,fr,es}.js).
  const LANG_META = {
    en: { wordListLabel: "Word list — 11,000 built in, or add your own [WIP]", builtInCount: "11,000" },
    nl: { wordListLabel: "Woordenlijst — 12.000 ingebouwd, of voeg je eigen woorden toe [WIP]", builtInCount: "12,000" },
    de: { wordListLabel: "Wortliste — 3.000 integriert, oder füge eigene hinzu [WIP]", builtInCount: "3,000" },
    fr: { wordListLabel: "Liste de mots — 3 000 intégrés, ou ajoutez les vôtres [WIP]", builtInCount: "3,000" },
    es: { wordListLabel: "Lista de palabras — 3000 incorporadas, o añade las tuyas [WIP]", builtInCount: "3,000" },
    it: { wordListLabel: "Lista di parole — 3.000 integrate, o aggiungi le tue [WIP]", builtInCount: "3,000" },
    cs: { wordListLabel: "Seznam slov — 3 000 vestavěných, nebo přidejte vlastní [WIP]", builtInCount: "3,000" },
  };
  // Only English has a rule-based spelling-to-sound fallback (js/phonetics-en.js);
  // every other language depends entirely on its built-in pronunciation
  // dictionary, so a CSV word outside that dictionary can't get a rhyme key.
  function oovCsvWarning(lang) {
    return lang === "en" ? "" : " Words not already in the built-in dictionary won't have a known pronunciation, so they'll be skipped.";
  }

  let currentLanguage = "en";
  let csvWords = [];
  let libraryMode = "builtin"; // 'builtin' | 'add' | 'only'

  // Difficulty mix: two boundary percentages split the built-in library into
  // easy / intermediate / complex. Defaults to 80/10/10.
  const diffSplitByLang = {
    en: [80, 90],
    nl: [80, 90],
    de: [80, 90],
    fr: [80, 90],
    es: [80, 90],
    it: [80, 90],
    cs: [80, 90],
  };
  // Kept as a live reference into diffSplitByLang[currentLanguage] — every
  // read/write site below just uses `diffSplit`, and mutating its elements
  // (diffSplit[0] = ...) mutates the per-language slot automatically since
  // arrays are references. Repointed on language switch, see below.
  let diffSplit = diffSplitByLang[currentLanguage];

  // Word-deletion mode: clicking a word (in place of showing a definition)
  // permanently excludes it from future generate() calls for the language
  // it was clicked in — a word's spelling doesn't carry across languages,
  // so like diffSplitByLang this is kept per-language rather than global.
  const deletedWordSets = {
    en: new Set(), nl: new Set(), de: new Set(), fr: new Set(), es: new Set(), it: new Set(), cs: new Set(),
  };

  let selectedCount = 20;
  let customCountActive = false;
  let playlistVisible = true;
  let playlistSource = "youtube";
  let localBeatIndex = 0;
  let localLoop = true;
  let localVolume = 0.7;
  let guidelinesOpen = true;
  let optionsOpen = true;
  let advancedOpen = false;
  let autoRefreshEnabled = false;
  let autoRefreshSeconds = 60;
  let defStyle = "links"; // 'links' | 'simple' | 'full' | 'delete' | 'copy'
  let bugReportNoticeShown = false; // only surface the feature-support reminder the first time Bug Report is clicked
  let activeTypes = new Set(["perfect"]); // near still hidden; slant toggled via #slantToggle below

  // Only meaningful while "slant" is active (see slantRatioRow/
  // slantMinScoreRow): slantRatio is the target % of results drawn from the
  // curated slant DB vs the phonetic "perfect" pool; slantMinScorePos is a
  // 0-100 slider position mapped (log-scale, see slantScoreFromPos) onto the
  // Datamuse rel_nry score range actually present in the DB, so position 0
  // always means "the weakest score in the database", not a fixed number.
  let slantRatio = 50;
  let slantMinScorePos = 0;

  // Upper handle maxes out at "Any" (no cap) rather than literally capping
  // at 6 — most words are well under that anyway, so it reads as "off" at
  // the top. The lower handle has no such escape hatch: 1 already is the
  // real minimum, so it's a no-op filter at the bottom.
  const SYLLABLE_SLIDER_MAX = 6;
  let minSyllables = 1;
  let maxSyllables = SYLLABLE_SLIDER_MAX;

  // 'off' = no filtering, 'on' = exclude sensitive words (default), 'only'
  // = the inverse — restrict the pool to just the sensitive-words list.
  const SENSITIVE_MODES = ["off", "on", "only"];
  let sensitiveWordMode = "on";

  // Word categories: each pill is an independent on/off toggle (not
  // exclusive like the sensitive-mode pills), so a word passes the filter
  // if it belongs to ANY enabled category. "other" is a catch-all, not a
  // curated list — see wordCategoriesOf below and data/word-categories.js.
  // English-only for now (that data file only has an `en` entry); other
  // languages skip this filter entirely in filterPool rather than having
  // every word fall into "other" and risk an empty pool if that's disabled.
  const CATEGORY_LIST = [
    { id: "spiritual", label: "Spiritual" },
    { id: "food", label: "Food" },
    { id: "animals", label: "Animals" },
    { id: "work", label: "Work" },
    { id: "love", label: "Love" },
    { id: "money", label: "Money" },
    { id: "nature", label: "Nature" },
    { id: "body", label: "Body" },
    { id: "street", label: "Street" },
    { id: "other", label: "Other" },
  ];
  let enabledCategories = new Set(CATEGORY_LIST.map((c) => c.id));

  // Word type (part of speech): same independent-toggle, "any enabled tag
  // keeps the word" shape as categories above — see wordPosOf and
  // data/pos-data.js. Also English-only (that data file has no other-
  // language coverage), and also skipped entirely in filterPool for other
  // languages rather than dumping everything into "other".
  const POS_LIST = [
    { id: "noun", label: "Noun" },
    { id: "verb", label: "Verb" },
    { id: "adjective", label: "Adjective" },
    { id: "adverb", label: "Adverb" },
    { id: "other", label: "Other" },
  ];
  let enabledPos = new Set(POS_LIST.map((p) => p.id));

  const VALID_THEMES = ["dark", "light", "magenta", "neon-purple", "neon"];
  let currentTheme = "dark";

  const TIMER_SOUNDS = ["chime", "bell", "beep"];
  let timerSound = "chime";
  let timerVolume = 0.7; // 0..1, unlike the rest of the timer state this IS persisted — it's a preference, not session state
  let timerMode = "simple"; // 'simple' | 'multi' — also persisted, unlike the live countdown itself (see the timer state block below)
  let timerLoop = false;
  const TIMER_SIZES = ["normal", "big"];
  let timerSize = "normal"; // 'big' makes a running countdown fill almost the whole screen; persisted
  let timerDurationMinutes = [5, 10, 15, 20, 25, 30]; // editable via the Advanced-panel inputs, also persisted
  const TIMER_DURATION_UNITS = ["minutes", "seconds"];
  let timerDurationUnit = "minutes"; // whether the 6 values above mean minutes or seconds; also persisted

  let metronomeBpm = 120; // persisted, like timerVolume — a preference, not session state
  let metronomeVolume = 0.7; // 0..1, persisted the same way as timerVolume
  // 0 = no emphasis, otherwise every Nth beat (1st, N+1th, ...) plays louder
  // and at a different pitch — persisted the same way as metronomeBpm.
  let metronomeEmphasisEvery = 0;
  const METRONOME_EMPHASIS_OPTIONS = [0, 4, 8, 16];

  // Collab mode: x people rhyme together sequentially, each pair-card
  // colored by whose turn it is. collabEnabled only seeds the checkbox at
  // init (see the playlistVisible pattern above) — collabToggle.checked is
  // the source of truth afterward. collabPairsPerTurn is an explicit
  // dropdown choice, not derived from selectedCount — see
  // assignCollabColors below for how pairs are split into per-person turns.
  let collabEnabled = false;
  let collabCount = 2;
  const COLLAB_MIN = 2;
  const COLLAB_MAX = 8;
  let collabPairsPerTurn = 2;
  const COLLAB_PAIRS_PER_TURN_MIN = 1;
  const COLLAB_PAIRS_PER_TURN_MAX = 5;

  // Keyboard shortcuts: opt-in (default off) so they never surprise someone
  // who hasn't turned them on. shortcutsEnabled only seeds the checkbox at
  // init, same as collabEnabled above — shortcutsToggle.checked is the
  // source of truth afterward.
  let shortcutsEnabled = false;

  // ---- persisted settings ----
  // Everything here is a user preference, not session data (a CSV upload
  // isn't remembered — file inputs can't be restored anyway, and Dutch/
  // English word lists aren't cross-compatible, see the language switch
  // handler below), so we only persist the small settings surface.
  const SETTINGS_KEY = "rhymeflow:settings";

  function loadSettings() {
    let stored;
    try {
      stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    } catch (e) {
      return; // corrupted JSON — fall back to defaults
    }
    if (!stored || typeof stored !== "object") return;
    if (Object.prototype.hasOwnProperty.call(LANGS, stored.language)) currentLanguage = stored.language;
    const isValidSplit = (s) =>
      Array.isArray(s) && s.length === 2 &&
      s.every((v) => typeof v === "number" && v >= 0 && v <= 100) &&
      s[0] <= s[1];
    if (stored.diffSplitByLang && typeof stored.diffSplitByLang === "object") {
      for (const lang of ["en", "nl", "de", "fr", "es", "it", "cs"]) {
        const s = stored.diffSplitByLang[lang];
        if (isValidSplit(s)) diffSplitByLang[lang] = s;
      }
    }
    if (typeof stored.selectedCount === "number" && stored.selectedCount > 0) {
      selectedCount = stored.selectedCount;
    }
    if (typeof stored.customCountActive === "boolean") customCountActive = stored.customCountActive;
    if (typeof stored.playlistVisible === "boolean") playlistVisible = stored.playlistVisible;
    if (["spotify", "youtube", "local", "metronome"].includes(stored.playlistSource)) playlistSource = stored.playlistSource;
    if (
      typeof stored.localBeatIndex === "number" &&
      Number.isInteger(stored.localBeatIndex) &&
      stored.localBeatIndex >= 0 &&
      stored.localBeatIndex < LOCAL_BEATS.length
    ) {
      localBeatIndex = stored.localBeatIndex;
    }
    if (typeof stored.localLoop === "boolean") localLoop = stored.localLoop;
    if (typeof stored.localVolume === "number" && stored.localVolume >= 0 && stored.localVolume <= 1) {
      localVolume = stored.localVolume;
    }
    if (typeof stored.guidelinesOpen === "boolean") guidelinesOpen = stored.guidelinesOpen;
    if (typeof stored.optionsOpen === "boolean") optionsOpen = stored.optionsOpen;
    if (typeof stored.advancedOpen === "boolean") advancedOpen = stored.advancedOpen;
    if (typeof stored.autoRefreshEnabled === "boolean") autoRefreshEnabled = stored.autoRefreshEnabled;
    if (typeof stored.autoRefreshSeconds === "number" && stored.autoRefreshSeconds >= 5) {
      autoRefreshSeconds = stored.autoRefreshSeconds;
    }
    if (["links", "simple", "full", "delete", "copy"].includes(stored.defStyle)) {
      defStyle = stored.defStyle;
    }
    if (typeof stored.bugReportNoticeShown === "boolean") bugReportNoticeShown = stored.bugReportNoticeShown;
    if (stored.deletedWordsByLang && typeof stored.deletedWordsByLang === "object") {
      for (const lang of ["en", "nl", "de", "fr", "es", "it", "cs"]) {
        const arr = stored.deletedWordsByLang[lang];
        if (Array.isArray(arr)) deletedWordSets[lang] = new Set(arr.filter((w) => typeof w === "string"));
      }
    }
    if (typeof stored.maxSyllables === "number" && stored.maxSyllables >= 1 && stored.maxSyllables <= SYLLABLE_SLIDER_MAX) {
      maxSyllables = stored.maxSyllables;
    }
    if (typeof stored.minSyllables === "number" && stored.minSyllables >= 1 && stored.minSyllables <= maxSyllables) {
      minSyllables = stored.minSyllables;
    }
    if (stored.slantEnabled === true) activeTypes.add("slant");
    if (typeof stored.slantRatio === "number" && stored.slantRatio >= 0 && stored.slantRatio <= 100) {
      slantRatio = stored.slantRatio;
    }
    if (typeof stored.slantMinScorePos === "number" && stored.slantMinScorePos >= 0 && stored.slantMinScorePos <= 100) {
      slantMinScorePos = stored.slantMinScorePos;
    }
    if (SENSITIVE_MODES.includes(stored.sensitiveWordMode)) sensitiveWordMode = stored.sensitiveWordMode;
    if (Array.isArray(stored.enabledCategories)) {
      const knownIds = new Set(CATEGORY_LIST.map((c) => c.id));
      enabledCategories = new Set(stored.enabledCategories.filter((c) => knownIds.has(c)));
    }
    if (Array.isArray(stored.enabledPos)) {
      const knownIds = new Set(POS_LIST.map((p) => p.id));
      enabledPos = new Set(stored.enabledPos.filter((p) => knownIds.has(p)));
    }
    if (VALID_THEMES.includes(stored.theme)) currentTheme = stored.theme;
    if (TIMER_SOUNDS.includes(stored.timerSound)) timerSound = stored.timerSound;
    if (typeof stored.timerVolume === "number" && stored.timerVolume >= 0 && stored.timerVolume <= 1) {
      timerVolume = stored.timerVolume;
    }
    if (
      Array.isArray(stored.timerDurationMinutes) &&
      stored.timerDurationMinutes.length === 6 &&
      stored.timerDurationMinutes.every((m) => typeof m === "number" && m >= 1 && m <= 180)
    ) {
      timerDurationMinutes = stored.timerDurationMinutes;
    }
    if (TIMER_DURATION_UNITS.includes(stored.timerDurationUnit)) timerDurationUnit = stored.timerDurationUnit;
    if (stored.timerMode === "simple" || stored.timerMode === "multi") timerMode = stored.timerMode;
    if (typeof stored.timerLoop === "boolean") timerLoop = stored.timerLoop;
    if (TIMER_SIZES.includes(stored.timerSize)) timerSize = stored.timerSize;
    if (typeof stored.metronomeBpm === "number" && stored.metronomeBpm >= 40 && stored.metronomeBpm <= 240) {
      metronomeBpm = stored.metronomeBpm;
    }
    if (typeof stored.metronomeVolume === "number" && stored.metronomeVolume >= 0 && stored.metronomeVolume <= 1) {
      metronomeVolume = stored.metronomeVolume;
    }
    if (METRONOME_EMPHASIS_OPTIONS.includes(stored.metronomeEmphasisEvery)) {
      metronomeEmphasisEvery = stored.metronomeEmphasisEvery;
    }
    if (typeof stored.collabEnabled === "boolean") collabEnabled = stored.collabEnabled;
    if (typeof stored.collabCount === "number" && stored.collabCount >= COLLAB_MIN && stored.collabCount <= COLLAB_MAX) {
      collabCount = stored.collabCount;
    }
    if (
      typeof stored.collabPairsPerTurn === "number" &&
      stored.collabPairsPerTurn >= COLLAB_PAIRS_PER_TURN_MIN &&
      stored.collabPairsPerTurn <= COLLAB_PAIRS_PER_TURN_MAX
    ) {
      collabPairsPerTurn = stored.collabPairsPerTurn;
    }
    if (typeof stored.shortcutsEnabled === "boolean") shortcutsEnabled = stored.shortcutsEnabled;
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        language: currentLanguage,
        diffSplitByLang,
        selectedCount,
        customCountActive,
        playlistVisible: playlistToggle.checked,
        playlistSource: playlistSourceSelect.value,
        localBeatIndex,
        localLoop,
        localVolume,
        guidelinesOpen: guidelinesDetails.open,
        optionsOpen: optionsDetails.open,
        advancedOpen: advancedDetails.open,
        autoRefreshEnabled: autoRefreshToggle.checked,
        autoRefreshSeconds,
        defStyle,
        bugReportNoticeShown,
        slantEnabled: activeTypes.has("slant"),
        slantRatio,
        slantMinScorePos,
        minSyllables,
        maxSyllables,
        sensitiveWordMode,
        enabledCategories: [...enabledCategories],
        enabledPos: [...enabledPos],
        theme: currentTheme,
        timerSound,
        timerVolume,
        timerDurationMinutes,
        timerDurationUnit,
        timerMode,
        timerLoop,
        timerSize,
        metronomeBpm,
        metronomeVolume,
        metronomeEmphasisEvery,
        collabEnabled: collabToggle.checked,
        collabCount,
        collabPairsPerTurn,
        shortcutsEnabled: shortcutsToggle.checked,
        deletedWordsByLang: Object.fromEntries(
          Object.entries(deletedWordSets).map(([lang, set]) => [lang, [...set]])
        ),
      }));
    } catch (e) {
      // storage full or unavailable (e.g. private browsing) — settings
      // just won't persist, nothing else to do about it here
    }
  }

  loadSettings();
  diffSplit = diffSplitByLang[currentLanguage]; // re-point now that loadSettings may have changed currentLanguage

  let builtInWords = LANGS[currentLanguage].words;
  let wordsByTier = LANGS[currentLanguage].byTier;

  let currentPairs = [];

  // ---- DOM ----
  const langPills = document.querySelectorAll(".lang-pill");
  const wordListLabel = document.getElementById("wordListLabel");
  const countPills = document.querySelectorAll(".count-pill");
  const customCountInput = document.getElementById("customCount");
  const typePills = document.querySelectorAll(".type-pill");
  const slantToggle = document.getElementById("slantToggle");
  const slantToggleRow = document.getElementById("slantToggleRow");
  const slantRatioRow = document.getElementById("slantRatioRow");
  const slantRatioSlider = document.getElementById("slantRatioSlider");
  const slantRatioValue = document.getElementById("slantRatioValue");
  const slantMinScoreRow = document.getElementById("slantMinScoreRow");
  const slantMinScoreSlider = document.getElementById("slantMinScoreSlider");
  const slantMinScoreValue = document.getElementById("slantMinScoreValue");
  const csvInput = document.getElementById("csvInput");
  const csvAddBtn = document.getElementById("csvAddBtn");
  const csvOnlyBtn = document.getElementById("csvOnlyBtn");
  const csvResetBtn = document.getElementById("csvResetBtn");
  const csvExampleBtn = document.getElementById("csvExampleBtn");
  const csvStatus = document.getElementById("csvStatus");
  const refreshBtnTop = document.getElementById("refreshBtnTop");
  const refreshBtnBottom = document.getElementById("refreshBtnBottom");
  const playlistToggle = document.getElementById("playlistToggle");
  const playlistPanel = document.getElementById("playlistPanel");
  const playlistSourceSelect = document.getElementById("playlistSourceSelect");
  const spotifyEmbed = document.getElementById("spotifyEmbed");
  const youtubeEmbed = document.getElementById("youtubeEmbed");
  const localPlayer = document.getElementById("localPlayer");
  const localPlayerTrack = document.getElementById("localPlayerTrack");
  const localPlayerPrevBtn = document.getElementById("localPlayerPrevBtn");
  const localPlayerPlayBtn = document.getElementById("localPlayerPlayBtn");
  const localPlayerNextBtn = document.getElementById("localPlayerNextBtn");
  const localPlayerLoopBtn = document.getElementById("localPlayerLoopBtn");
  const localPlayerVolumeSlider = document.getElementById("localPlayerVolumeSlider");
  const localPlayerVolumeValue = document.getElementById("localPlayerVolumeValue");
  const localPlayerSeek = document.getElementById("localPlayerSeek");
  const localPlayerCurrentTime = document.getElementById("localPlayerCurrentTime");
  const localPlayerDuration = document.getElementById("localPlayerDuration");
  const collabToggle = document.getElementById("collabToggle");
  const collabOptionsRow = document.getElementById("collabOptionsRow");
  const collabCountInput = document.getElementById("collabCountInput");
  const collabSwatches = document.getElementById("collabSwatches");
  const collabPairsPerTurnRow = document.getElementById("collabPairsPerTurnRow");
  const collabPairsPerTurnSelect = document.getElementById("collabPairsPerTurnSelect");
  const shortcutsToggle = document.getElementById("shortcutsToggle");
  const guidelinesDetails = document.getElementById("guidelinesDetails");
  const optionsDetails = document.getElementById("optionsDetails");
  const advancedDetails = document.getElementById("advancedDetails");
  const revealModePills = document.querySelectorAll(".reveal-mode-pill");
  const autoRefreshToggle = document.getElementById("autoRefreshToggle");
  const autoRefreshSecondsInput = document.getElementById("autoRefreshSeconds");
  const defStylePills = document.querySelectorAll(".def-style-pill");
  const defStyleSimplePill = document.querySelector('.def-style-pill[data-def-style="simple"]');
  const showAllDefsRow = document.getElementById("showAllDefsRow");
  const showAllDefsBtn = document.getElementById("showAllDefsBtn");
  const deletedWordsSection = document.getElementById("deletedWordsSection");
  const downloadDeletedBtn = document.getElementById("downloadDeletedBtn");
  const clearDeletedBtn = document.getElementById("clearDeletedBtn");
  const deletedStatus = document.getElementById("deletedStatus");
  const resetSettingsBtn = document.getElementById("resetSettingsBtn");
  const resetSettingsStatus = document.getElementById("resetSettingsStatus");
  const hideUiBtn = document.getElementById("hideUiBtn");
  const settingsCol = document.querySelector(".settings-col");
  const pairsContainer = document.getElementById("pairsContainer");
  const countInfo = document.getElementById("countInfo");
  const diffSlider = document.getElementById("diffSlider");
  const diffTrack = diffSlider.querySelector(".diff-slider-track");
  const diffSegEasy = document.getElementById("diffSegEasy");
  const diffSegMid = document.getElementById("diffSegMid");
  const diffSegHard = document.getElementById("diffSegHard");
  const diffHandle1 = document.getElementById("diffHandle1");
  const diffHandle2 = document.getElementById("diffHandle2");
  const diffPctEasy = document.getElementById("diffPctEasy");
  const diffPctMid = document.getElementById("diffPctMid");
  const diffPctHard = document.getElementById("diffPctHard");
  const sylSlider = document.getElementById("sylSlider");
  const sylTrack = sylSlider.querySelector(".diff-slider-track");
  const sylSliderFill = document.getElementById("sylSliderFill");
  const sylHandleMin = document.getElementById("sylHandleMin");
  const sylHandleMax = document.getElementById("sylHandleMax");
  const sylRangeValue = document.getElementById("sylRangeValue");
  const sensitiveModeRow = document.getElementById("sensitiveModeRow");
  const sensitiveModePills = document.querySelectorAll(".sensitive-mode-pill");
  const categoryRow = document.getElementById("categoryRow");
  const categoryPills = document.querySelectorAll(".category-pill");
  const posRow = document.getElementById("posRow");
  const posPills = document.querySelectorAll(".pos-pill");
  const practicesPanel = document.getElementById("practicesPanel");
  const practicesButtonRow = document.getElementById("practicesButtonRow");
  const themeSwatches = document.querySelectorAll(".theme-swatch");
  const shareWhatsappBtn = document.getElementById("shareWhatsappBtn");
  const shareFacebookBtn = document.getElementById("shareFacebookBtn");
  const shareInstagramBtn = document.getElementById("shareInstagramBtn");
  const shareStatus = document.getElementById("shareStatus");
  const infoBtn = document.getElementById("infoBtn");
  const bugReportBtn = document.getElementById("bugReportBtn");
  const showTimerBtn = document.getElementById("showTimerBtn");
  const timerCloseBtn = document.getElementById("timerCloseBtn");
  const timerPanel = document.getElementById("timerPanel");
  const timerOptionsGroup = document.getElementById("timerOptionsGroup");
  const timerSetup = document.getElementById("timerSetup");
  const timerModePills = document.querySelectorAll(".timer-mode-pill");
  const timerSoundPills = document.querySelectorAll(".timer-sound-pill");
  const timerSoundPreviewBtn = document.getElementById("timerSoundPreviewBtn");
  const timerVolumeSlider = document.getElementById("timerVolumeSlider");
  const timerVolumeValue = document.getElementById("timerVolumeValue");
  const timerDurationBtns = document.querySelectorAll(".timer-duration-btn");
  const timerDurationInputs = document.querySelectorAll(".timer-duration-input");
  const timerDurationUnitPills = document.querySelectorAll(".timer-duration-unit-pill");
  const practiceFlashEl = document.getElementById("practiceFlash");
  const timerSequenceEl = document.getElementById("timerSequence");
  const timerMultiActions = document.getElementById("timerMultiActions");
  const timerReturnBtn = document.getElementById("timerReturnBtn");
  const timerLoopBtn = document.getElementById("timerLoopBtn");
  const timerSizePills = document.querySelectorAll(".timer-size-pill");
  const timerConfirmBtn = document.getElementById("timerConfirmBtn");
  const timerRunningEl = document.getElementById("timerRunning");
  const timerRunningSequenceEl = document.getElementById("timerRunningSequence");
  const timerCountdownEl = document.getElementById("timerCountdown");
  const metronomePlayer = document.getElementById("metronomePlayer");
  const metronomeBpmSlider = document.getElementById("metronomeBpmSlider");
  const metronomeBpmValue = document.getElementById("metronomeBpmValue");
  const metronomeVolumeSlider = document.getElementById("metronomeVolumeSlider");
  const metronomeVolumeValue = document.getElementById("metronomeVolumeValue");
  const metronomeToggleBtn = document.getElementById("metronomeToggleBtn");
  const metronomeBeatEl = document.getElementById("metronomeBeat");
  const metronomeEmphasisPills = document.querySelectorAll(".metronome-emphasis-pill");
  const showNotepadBtn = document.getElementById("showNotepadBtn");
  const notepadCloseBtn = document.getElementById("notepadCloseBtn");
  const notepadPanel = document.getElementById("notepadPanel");
  const notepadTextarea = document.getElementById("notepadTextarea");
  const notepadClearBtn = document.getElementById("notepadClearBtn");
  const notepadDownloadBtn = document.getElementById("notepadDownloadBtn");
  const shortcutsPanel = document.getElementById("shortcutsPanel");
  const shortcutsCloseBtn = document.getElementById("shortcutsCloseBtn");

  // Heuristic syllable counter (vowel-group count, with a naive silent-e
  // correction). Not phonetically exact, but the built-in pronunciation data
  // (js/cmu-decoder.js and the per-language *-rhyme.js decoders) only encodes
  // each word's rhyming tail, not its full syllable structure, so this is
  // what backs the "max syllables" slider across all six languages.
  function countSyllables(word) {
    const w = word.toLowerCase().replace(/[^a-z]/g, "");
    if (!w) return 0;
    const groups = w.match(/[aeiouy]+/g) || [];
    let count = groups.length || 1;
    if (count > 1 && /[^aeiouy]e$/.test(w)) count--;
    return count;
  }

  // Rhyme-tail boundary, reusing the same vowel-group idea as
  // countSyllables: the start of the LAST vowel cluster in the word — the
  // same vowel+coda shape the CMU-based rhyme key uses (js/cmu-decoder.js),
  // just derived from spelling instead of a pronunciation dictionary so it
  // works the same way for every language.
  function lastVowelGroupStart(word) {
    const re = /[aeiouy]+/gi;
    let m, start = -1;
    while ((m = re.exec(word))) start = m.index;
    return start;
  }
  // Only word B (the "answer") ever gets masked — word A stays fully
  // visible as the prompt. Every mode here is "like Single words" (no real
  // content leaked) plus exactly one bare unit of hint — never a string of
  // placeholder dots padded out to the word's real length, which would
  // leak the length itself. 'pairs' and 'words' pass the word through
  // unchanged: 'words' hides the whole slot via CSS instead (see
  // updateRevealModeUI), so what's rendered underneath doesn't matter.
  function maskedDisplay(word, part) {
    if (part !== "b") return word;
    if (revealMode === "syllable") return "•"; // a single mark, no letters, no length hint
    if (revealMode === "letter") return word.slice(0, 1); // just the first letter, nothing else
    if (revealMode === "family") {
      const start = lastVowelGroupStart(word);
      return start >= 0 ? word.slice(start) : word; // just the rhyming tail, nothing else
    }
    return word;
  }

  const sensitiveWordSets = Object.fromEntries(
    Object.entries(typeof SENSITIVE_WORDS !== "undefined" ? SENSITIVE_WORDS : {})
      .map(([lang, words]) => [lang, new Set(words)])
  );

  const wordCategorySets = Object.fromEntries(
    Object.entries(typeof WORD_CATEGORIES !== "undefined" ? WORD_CATEGORIES : {})
      .map(([lang, cats]) => [lang, Object.fromEntries(
        Object.entries(cats).map(([id, words]) => [id, new Set(words)])
      )])
  );

  // A word can land in more than one curated category (e.g. "bread" is both
  // Food and Money slang) — this returns every match, or ["other"] when the
  // word isn't in any curated list for the current language.
  function wordCategoriesOf(word) {
    const cats = wordCategorySets[currentLanguage];
    if (!cats) return ["other"];
    const matches = [];
    for (const id in cats) {
      if (cats[id].has(word)) matches.push(id);
    }
    return matches.length ? matches : ["other"];
  }

  // POS_DATA is already a flat word -> tags[] map (no per-language nesting,
  // unlike WORD_CATEGORIES) since it's English-only to begin with — see
  // POS_LIST above. A word with no entry (Datamuse returned no confident
  // tag) falls under "other", same convention as wordCategoriesOf.
  function wordPosOf(word) {
    if (typeof POS_DATA === "undefined") return ["other"];
    const tags = POS_DATA[word];
    return tags && tags.length ? tags : ["other"];
  }

  // Applies the syllable range, word-deletion list, category filter, and
  // (in "on" mode) the sensitive-words exclusion to a raw word pool. Called
  // on each tier/CSV pool before sampling (rather than on the final
  // generated pairs) so proportions from the difficulty slider still hold,
  // and so a pair never gets built around a word that's about to be
  // filtered out anyway.
  // "only" mode is deliberately NOT handled here — see generateSensitiveOnlyPairs.
  function filterPool(pool) {
    let out = pool;
    if (minSyllables > 1) {
      out = out.filter((w) => countSyllables(w) >= minSyllables);
    }
    if (maxSyllables < SYLLABLE_SLIDER_MAX) {
      out = out.filter((w) => countSyllables(w) <= maxSyllables);
    }
    const deleted = deletedWordSets[currentLanguage];
    if (deleted && deleted.size) out = out.filter((w) => !deleted.has(w));
    if (sensitiveWordMode === "on") {
      const blocked = sensitiveWordSets[currentLanguage];
      if (blocked && blocked.size) out = out.filter((w) => !blocked.has(w));
    }
    // English-only (see wordCategoriesOf) — other languages have no curated
    // data, so applying this there would put every word under "other" and
    // risk emptying the pool if that single bucket got disabled.
    if (currentLanguage === "en" && enabledCategories.size < CATEGORY_LIST.length) {
      out = out.filter((w) => wordCategoriesOf(w).some((c) => enabledCategories.has(c)));
    }
    // English-only (see wordPosOf) for the same reason as categories above.
    if (currentLanguage === "en" && enabledPos.size < POS_LIST.length) {
      out = out.filter((w) => wordPosOf(w).some((p) => enabledPos.has(p)));
    }
    return out;
  }

  // The built-in sensitive words for the current language, in scope of the
  // syllable range and deletion list but NOT of the difficulty-mix sampling
  // (see generateSensitiveOnlyPairs) — they're rare enough that leaving
  // them to the weighted random sample could drop them from the pool
  // entirely on a given generate() call, defeating "only" mode.
  function sensitiveWordsInScope() {
    const blocked = sensitiveWordSets[currentLanguage];
    if (!blocked || !blocked.size) return [];
    let out = builtInWords.filter((w) => blocked.has(w));
    if (minSyllables > 1) out = out.filter((w) => countSyllables(w) >= minSyllables);
    if (maxSyllables < SYLLABLE_SLIDER_MAX) out = out.filter((w) => countSyllables(w) <= maxSyllables);
    const deleted = deletedWordSets[currentLanguage];
    if (deleted && deleted.size) out = out.filter((w) => !deleted.has(w));
    if (currentLanguage === "en" && enabledCategories.size < CATEGORY_LIST.length) {
      out = out.filter((w) => wordCategoriesOf(w).some((c) => enabledCategories.has(c)));
    }
    if (currentLanguage === "en" && enabledPos.size < POS_LIST.length) {
      out = out.filter((w) => wordPosOf(w).some((p) => enabledPos.has(p)));
    }
    return out;
  }

  // "Only" mode should mean "at least one side of the pair is sensitive,"
  // not "both sides are" — pairing against a pool restricted to sensitive
  // words only (the old behavior) forced both sides to be sensitive, since
  // pairs can only be built from words present in the pool. Instead this
  // pairs the sensitive words against the full normal pool, generates every
  // pair the combined pool can support (not just `selectedCount` of them —
  // sensitive words are rare, so a smaller ask could exhaust before finding
  // enough of them), then keeps only the pairs that touch a sensitive word.
  // Datamuse rel_nry score range actually present in the curated slant DB —
  // sizes the minimum-strength slider. Computed once: scanning 70k+ pairs on
  // every generate() would be wasteful for a number that never changes.
  const SLANT_SCORE_BOUNDS = (() => {
    if (typeof SLANT_RHYMES_DATAMUSE === "undefined") return null;
    let min = Infinity, max = -Infinity;
    for (const p of SLANT_RHYMES_DATAMUSE.pairs) {
      for (const s of [p.score_a, p.score_b]) {
        if (typeof s === "number") {
          if (s < min) min = s;
          if (s > max) max = s;
        }
      }
    }
    return min <= max ? { min, max } : null;
  })();

  // Maps the 0-100 slider position to an actual score on a log scale —
  // scores span roughly 3 to 130,000, so a linear slider would waste nearly
  // all of its range on thresholds nobody would ever want.
  function slantScoreFromPos(pos) {
    if (!SLANT_SCORE_BOUNDS) return 0;
    const { min, max } = SLANT_SCORE_BOUNDS;
    if (max <= min) return min;
    return Math.round(min * Math.pow(max / min, pos / 100));
  }

  // The stronger of a pair's two directional scores — either can be null
  // (Datamuse doesn't surface every relation both ways), so a pair with
  // neither direction scored reads as having no evidence at all, which
  // excludes it even at the slider's lowest ("weakest score in the DB")
  // position.
  function pairSlantScore(p) {
    const a = typeof p.score_a === "number" ? p.score_a : -Infinity;
    const b = typeof p.score_b === "number" ? p.score_b : -Infinity;
    return Math.max(a, b);
  }

  // The curated Datamuse slant-rhyme database only covers English — other
  // languages fall back to the phonetic heuristic in classifyPair. Also
  // applies the minimum-strength slider, so both call sites below (and the
  // generate() call site) get the current threshold for free.
  function slantDbForCurrentLanguage() {
    if (currentLanguage !== "en" || typeof SLANT_RHYMES_DATAMUSE === "undefined") return null;
    const threshold = slantScoreFromPos(slantMinScorePos);
    return SLANT_RHYMES_DATAMUSE.pairs.filter((p) => pairSlantScore(p) >= threshold);
  }

  function generateSensitiveOnlyPairs(types, getKey) {
    const blocked = sensitiveWordSets[currentLanguage];
    const sensitiveWords = sensitiveWordsInScope();
    if (!blocked || sensitiveWords.length === 0) return [];
    const pool = activeWordList().concat(sensitiveWords);
    const abundant = generatePairs(pool, Number.MAX_SAFE_INTEGER, types, getKey, slantDbForCurrentLanguage(), slantRatio);
    return abundant
      // Exactly one side flagged, not "at least one" — a handful of words
      // (e.g. "bullshit", "git") exist in both the normal library and the
      // blocklist, since filterPool() deliberately doesn't strip blocked
      // words out of the normal pool here (comment above), so two
      // different blocked words can otherwise rhyme together and both
      // pass an `||` check. The masking logic below assumes exactly one
      // side is the sensitive word.
      .filter((p) => blocked.has(p.a) !== blocked.has(p.b))
      .slice(0, selectedCount)
      // The sensitive word always ends up in slot "a": every reveal mode
      // only ever masks or hides slot "b" (maskedDisplay, and the
      // .single-words CSS rule), so this is what makes "Single words" (and
      // every partial-reveal mode) show the profanity word rather than risk
      // masking it while showing the ordinary word in the clear.
      .map((p) => (blocked.has(p.a) ? p : { a: p.b, b: p.a, type: p.type, sound: p.sound }));
  }

  function sampleWithRepeats(pool, n) {
    if (n <= 0 || pool.length === 0) return [];
    if (n <= pool.length) return shuffle(pool).slice(0, n);
    const out = shuffle(pool);
    while (out.length < n) out.push(pool[Math.floor(Math.random() * pool.length)]);
    return out;
  }

  // Builds a pool sized like the full built-in library, but drawn from each
  // difficulty tier in proportion to the slider split. Feeding this into the
  // existing rhyme indexer (rather than filtering pairs after the fact) lets
  // easy/intermediate/complex words still rhyme-pair across tiers.
  function ratioWeightedBuiltIn() {
    const [p1, p2] = diffSplit;
    const fractions = { easy: p1 / 100, intermediate: (p2 - p1) / 100, complex: (100 - p2) / 100 };
    const target = builtInWords.length;
    let out = [];
    for (const tier of ["easy", "intermediate", "complex"]) {
      const pool = filterPool(wordsByTier[tier]);
      out = out.concat(sampleWithRepeats(pool, Math.round(target * fractions[tier])));
    }
    return out;
  }

  function activeWordList() {
    if (libraryMode === "only") return filterPool(csvWords);
    const weighted = ratioWeightedBuiltIn();
    if (libraryMode === "add") return weighted.concat(filterPool(csvWords));
    return weighted;
  }

  function setCountPillsUI() {
    countPills.forEach((btn) => {
      const isMatch = !customCountActive && Number(btn.dataset.count) === selectedCount;
      btn.classList.toggle("active", isMatch);
    });
  }

  countPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedCount = Number(btn.dataset.count);
      customCountActive = false;
      customCountInput.value = "";
      setCountPillsUI();
      saveSettings();
    });
  });

  customCountInput.addEventListener("input", () => {
    const v = parseInt(customCountInput.value, 10);
    if (v > 0) {
      selectedCount = v;
      customCountActive = true;
      setCountPillsUI();
      saveSettings();
    }
  });

  function setLangPillsUI() {
    langPills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lang === currentLanguage);
    });
    wordListLabel.textContent = LANG_META[currentLanguage].wordListLabel;
    // The curated slant-rhyme data is English-only; other languages would
    // fall back to the low-quality phonetic heuristic, so hide the toggle
    // rather than offer a feature that doesn't hold up.
    slantToggleRow.hidden = !slantDbForCurrentLanguage();
    updateSlantOptionsUI();
    // Word categories are English-only too (see wordCategoriesOf) — hide
    // the row rather than show pills that would have no effect.
    categoryRow.hidden = currentLanguage !== "en";
    // Word type (POS) is English-only too (see wordPosOf).
    posRow.hidden = currentLanguage !== "en";
    // The sensitive-word list has no entries at all for some languages
    // (currently Czech — see data/sensitive-words.js) — hide the row there
    // rather than offer Filter out/Only modes that would silently do nothing.
    sensitiveModeRow.hidden = !(sensitiveWordSets[currentLanguage] && sensitiveWordSets[currentLanguage].size);
    // Simple Definition's glosses come from WORDNET_DEFS, which only covers
    // English — hide the pill for every other language rather than offer a
    // style that can only ever show "No definition found."
    defStyleSimplePill.hidden = currentLanguage !== "en";
  }

  // The ratio/min-score sliders only make sense once slant rhymes are both
  // supported (curated DB exists for this language) and actually enabled.
  function updateSlantOptionsUI() {
    const show = activeTypes.has("slant") && !!slantDbForCurrentLanguage();
    slantRatioRow.hidden = !show;
    slantMinScoreRow.hidden = !show;
  }

  function updateSlantRatioUI() {
    slantRatioSlider.value = String(slantRatio);
    slantRatioValue.textContent = `${slantRatio}% slant`;
  }

  function updateSlantMinScoreUI() {
    slantMinScoreSlider.value = String(slantMinScorePos);
    slantMinScoreValue.textContent = `≥ ${slantScoreFromPos(slantMinScorePos)}`;
  }

  langPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      const lang = btn.dataset.lang;
      if (lang === currentLanguage) return;
      currentLanguage = lang;
      builtInWords = LANGS[currentLanguage].words;
      wordsByTier = LANGS[currentLanguage].byTier;
      // Each language keeps its own difficulty-mix slider position — their
      // tier sizes aren't comparable (see naturalSplit above), so a mix
      // that's meaningful in one language isn't in the other.
      diffSplit = diffSplitByLang[currentLanguage];
      // A CSV uploaded for one language won't have rhyme keys in another
      // (only English has a rule-based fallback for out-of-vocabulary
      // words), so drop it rather than silently producing a thinned-out or
      // empty word list.
      libraryMode = "builtin";
      csvWords = [];
      csvInput.value = "";
      csvStatus.textContent = `Using the built-in ${LANG_META[currentLanguage].builtInCount}-word library.`;
      setLangPillsUI();
      renderDiffUI();
      updateDeletedStatus();
      saveSettings();
      generate();
    });
  });

  function setTypePillsUI() {
    typePills.forEach((btn) => {
      btn.classList.toggle("active", activeTypes.has(btn.dataset.type));
    });
  }

  typePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.type;
      if (activeTypes.has(t)) {
        if (activeTypes.size > 1) activeTypes.delete(t); // keep at least one active
      } else {
        activeTypes.add(t);
      }
      setTypePillsUI();
    });
  });

  slantToggle.addEventListener("change", () => {
    if (slantToggle.checked) activeTypes.add("slant");
    else activeTypes.delete("slant");
    setTypePillsUI(); // keep the hidden type-pill row's state in sync too
    updateSlantOptionsUI();
    saveSettings();
    generate();
  });

  slantRatioSlider.addEventListener("input", () => {
    slantRatio = clamp(parseInt(slantRatioSlider.value, 10), 0, 100);
    updateSlantRatioUI();
  });
  slantRatioSlider.addEventListener("change", () => { saveSettings(); generate(); });

  slantMinScoreSlider.addEventListener("input", () => {
    slantMinScorePos = clamp(parseInt(slantMinScoreSlider.value, 10), 0, 100);
    updateSlantMinScoreUI();
  });
  slantMinScoreSlider.addEventListener("change", () => { saveSettings(); generate(); });

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function renderDiffUI() {
    const [p1, p2] = diffSplit;
    diffSegEasy.style.width = p1 + "%";
    diffSegMid.style.width = (p2 - p1) + "%";
    diffSegHard.style.width = (100 - p2) + "%";
    diffHandle1.style.left = p1 + "%";
    diffHandle2.style.left = p2 + "%";
    diffHandle1.setAttribute("aria-valuenow", String(p1));
    diffHandle2.setAttribute("aria-valuenow", String(p2));
    diffPctEasy.textContent = p1 + "%";
    diffPctMid.textContent = (p2 - p1) + "%";
    diffPctHard.textContent = (100 - p2) + "%";
  }

  function diffPercentFromEvent(evt) {
    const rect = diffTrack.getBoundingClientRect();
    const x = clamp(evt.clientX - rect.left, 0, rect.width);
    return Math.round((x / rect.width) * 100);
  }

  // Shared drag driver: captures the pointer on `captureEl` so pointermove/up
  // keep firing on it for the rest of the gesture no matter where the pointer
  // physically ends up, then applies `initialEvent` immediately as the first
  // move (so a press that starts mid-drag also jumps to that spot).
  function dragHandle(which, initialEvent, captureEl) {
    captureEl.setPointerCapture(initialEvent.pointerId);
    const onMove = (ev) => {
      // Belt-and-suspenders: if the browser ever fails to deliver the
      // matching pointerup/pointercancel (missed release, capture quirk),
      // a plain hover move still reports no button held — treat that as an
      // implicit release instead of dragging forever off a stale gesture.
      if (!(ev.buttons & 1)) { onUp(); return; }
      const v = diffPercentFromEvent(ev);
      if (which === 0) diffSplit[0] = clamp(v, 0, diffSplit[1]);
      else diffSplit[1] = clamp(v, diffSplit[0], 100);
      renderDiffUI();
    };
    const onUp = () => {
      captureEl.removeEventListener("pointermove", onMove);
      captureEl.removeEventListener("pointerup", onUp);
      captureEl.removeEventListener("pointercancel", onUp);
      // Release explicitly rather than relying on the implicit release on
      // pointerup — without this the element can keep intercepting every
      // later pointerdown on the slider (wherever it lands), making the bar
      // seem to drag itself on mere hover long after the mouse was released.
      if (captureEl.hasPointerCapture(initialEvent.pointerId)) {
        captureEl.releasePointerCapture(initialEvent.pointerId);
      }
      saveSettings();
      generate();
    };
    captureEl.addEventListener("pointermove", onMove);
    captureEl.addEventListener("pointerup", onUp);
    captureEl.addEventListener("pointercancel", onUp);
    onMove(initialEvent);
  }

  function bindDiffHandle(handle, which) {
    handle.addEventListener("pointerdown", (e) => {
      dragHandle(which, e, handle);
    });

    handle.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 10 : 1;
      let delta = 0;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -step;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = step;
      else return;
      e.preventDefault();
      if (which === 0) diffSplit[0] = clamp(diffSplit[0] + delta, 0, diffSplit[1]);
      else diffSplit[1] = clamp(diffSplit[1] + delta, diffSplit[0], 100);
      renderDiffUI();
      saveSettings();
      generate();
    });
  }

  bindDiffHandle(diffHandle1, 0);
  bindDiffHandle(diffHandle2, 1);

  // Pressing/tapping the bare track grabs the nearer handle and drags it,
  // exactly like grabbing the handle directly — not just a one-time jump.
  diffTrack.addEventListener("pointerdown", (e) => {
    const v = diffPercentFromEvent(e);
    const [p1, p2] = diffSplit;
    // Pick by direction first, not just nearest-distance: when both handles
    // sit on the same value (e.g. both dragged to 0), a pure distance tie
    // always "wins" for handle 1, whose range is then clamped to that same
    // single point — freezing the slider. Pressing outside [p1, p2] instead
    // grabs whichever handle the press is actually asking to move.
    let which;
    if (v < p1) which = 0;
    else if (v > p2) which = 1;
    else which = (v - p1) <= (p2 - v) ? 0 : 1;
    dragHandle(which, e, diffTrack);
  });

  // Syllable range slider: same two-handle-on-a-bar interaction as the
  // difficulty-mix slider above (dragHandle/bindDiffHandle), just over 6
  // discrete syllable counts (1..SYLLABLE_SLIDER_MAX) instead of a
  // continuous 0-100 split, so it gets its own value/percent conversions
  // and its own drag driver rather than reusing those directly.
  function syllablePercent(v) {
    return ((v - 1) / (SYLLABLE_SLIDER_MAX - 1)) * 100;
  }
  function syllableValueFromEvent(evt) {
    const rect = sylTrack.getBoundingClientRect();
    const x = clamp(evt.clientX - rect.left, 0, rect.width);
    return clamp(Math.round(1 + (x / rect.width) * (SYLLABLE_SLIDER_MAX - 1)), 1, SYLLABLE_SLIDER_MAX);
  }
  function syllableLabel(v) {
    return v >= SYLLABLE_SLIDER_MAX ? "Any" : String(v);
  }
  function renderSyllableUI() {
    const p1 = syllablePercent(minSyllables);
    const p2 = syllablePercent(maxSyllables);
    sylSliderFill.style.left = p1 + "%";
    sylSliderFill.style.right = (100 - p2) + "%";
    sylHandleMin.style.left = p1 + "%";
    sylHandleMax.style.left = p2 + "%";
    sylHandleMin.setAttribute("aria-valuenow", String(minSyllables));
    sylHandleMax.setAttribute("aria-valuenow", String(maxSyllables));
    if (maxSyllables >= SYLLABLE_SLIDER_MAX) {
      sylRangeValue.textContent = minSyllables <= 1 ? "Any" : `${minSyllables}+`;
    } else if (minSyllables === maxSyllables) {
      sylRangeValue.textContent = String(minSyllables);
    } else {
      sylRangeValue.textContent = `${minSyllables}–${syllableLabel(maxSyllables)}`;
    }
  }

  function dragSylHandle(which, initialEvent, captureEl) {
    captureEl.setPointerCapture(initialEvent.pointerId);
    const onMove = (ev) => {
      if (!(ev.buttons & 1)) { onUp(); return; }
      const v = syllableValueFromEvent(ev);
      if (which === "min") minSyllables = clamp(v, 1, maxSyllables);
      else maxSyllables = clamp(v, minSyllables, SYLLABLE_SLIDER_MAX);
      renderSyllableUI();
    };
    const onUp = () => {
      captureEl.removeEventListener("pointermove", onMove);
      captureEl.removeEventListener("pointerup", onUp);
      captureEl.removeEventListener("pointercancel", onUp);
      if (captureEl.hasPointerCapture(initialEvent.pointerId)) {
        captureEl.releasePointerCapture(initialEvent.pointerId);
      }
      saveSettings();
      generate();
    };
    captureEl.addEventListener("pointermove", onMove);
    captureEl.addEventListener("pointerup", onUp);
    captureEl.addEventListener("pointercancel", onUp);
    onMove(initialEvent);
  }

  function bindSylHandle(handle, which) {
    handle.addEventListener("pointerdown", (e) => {
      dragSylHandle(which, e, handle);
    });
    handle.addEventListener("keydown", (e) => {
      let delta = 0;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -1;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = 1;
      else return;
      e.preventDefault();
      if (which === "min") minSyllables = clamp(minSyllables + delta, 1, maxSyllables);
      else maxSyllables = clamp(maxSyllables + delta, minSyllables, SYLLABLE_SLIDER_MAX);
      renderSyllableUI();
      saveSettings();
      generate();
    });
  }

  bindSylHandle(sylHandleMin, "min");
  bindSylHandle(sylHandleMax, "max");

  sylTrack.addEventListener("pointerdown", (e) => {
    const v = syllableValueFromEvent(e);
    let which;
    if (v < minSyllables) which = "min";
    else if (v > maxSyllables) which = "max";
    else which = (v - minSyllables) <= (maxSyllables - v) ? "min" : "max";
    dragSylHandle(which, e, sylTrack);
  });

  function updateSensitiveModeUI() {
    sensitiveModePills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sensitiveMode === sensitiveWordMode);
    });
  }
  sensitiveModePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      sensitiveWordMode = btn.dataset.sensitiveMode;
      updateSensitiveModeUI();
      saveSettings();
      generate();
    });
  });

  // Unlike the sensitive-mode pills, these aren't mutually exclusive — each
  // one independently toggles its own category in/out of enabledCategories.
  function updateCategoryUI() {
    categoryPills.forEach((btn) => {
      btn.classList.toggle("active", enabledCategories.has(btn.dataset.category));
    });
  }
  categoryPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.category;
      if (enabledCategories.has(id)) enabledCategories.delete(id);
      else enabledCategories.add(id);
      updateCategoryUI();
      saveSettings();
      generate();
    });
  });

  // Word type (POS): same independent-toggle shape as categories above.
  function updatePosUI() {
    posPills.forEach((btn) => {
      btn.classList.toggle("active", enabledPos.has(btn.dataset.pos));
    });
  }
  posPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.pos;
      if (enabledPos.has(id)) enabledPos.delete(id);
      else enabledPos.add(id);
      updatePosUI();
      saveSettings();
      generate();
    });
  });

  // Practices: loaded from data/practices.md — fetched (not <script src>'d
  // like every other data file) specifically so it's a plain markdown file
  // editable by hand, see that file for the format. Each "# Heading" becomes
  // a button that reveals its own guidelines-style content block,
  // accordion-style, exactly like the old hardcoded "Simple Rhyme" did.
  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function inlineBold(s) {
    return s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  }
  function slugifyPracticeTitle(title) {
    return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "practice";
  }

  // Numbered lines become top-level steps; an indented "- " line becomes a
  // sub-point nested under the step above it (mirrors the old hand-written
  // <ol><li>...<ul class="guidelines-levels">...</ul></li></ol> markup).
  function renderPracticeBodyHtml(bodyLines) {
    const items = [];
    for (const line of bodyLines) {
      if (!line.trim()) continue;
      const top = line.match(/^\d+\.\s+(.*)$/);
      if (top) {
        items.push({ text: top[1].trim(), subItems: [] });
        continue;
      }
      const sub = line.match(/^\s+-\s+(.*)$/);
      if (sub && items.length) items[items.length - 1].subItems.push(sub[1].trim());
    }
    const li = items.map((item) => {
      const subHtml = item.subItems.length
        ? `<ul class="guidelines-levels">${item.subItems.map((s) => `<li>${inlineBold(escapeHtml(s))}</li>`).join("")}</ul>`
        : "";
      return `<li>${inlineBold(escapeHtml(item.text))}${subHtml}</li>`;
    }).join("");
    return `<ol>${li}</ol>`;
  }

  // Everything before the first "# Heading" (the how-this-file-works notes
  // at the top of practices.md) is deliberately ignored here, not rendered.
  function parsePracticesMarkdown(text) {
    const practices = [];
    let current = null;
    for (const rawLine of text.split("\n")) {
      const heading = rawLine.match(/^#\s+(.+?)\s*$/);
      if (heading) {
        current = { title: heading[1].trim(), bodyLines: [] };
        practices.push(current);
        continue;
      }
      if (current) current.bodyLines.push(rawLine);
    }
    return practices.map((p) => ({
      id: slugifyPracticeTitle(p.title),
      title: p.title,
      html: renderPracticeBodyHtml(p.bodyLines),
    }));
  }

  function renderPractices(practices) {
    if (practices.length === 0) return;
    practices.forEach(({ id, title, html }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill practice-pill";
      btn.dataset.practice = id;
      btn.setAttribute("aria-expanded", "false");
      btn.textContent = title;
      practicesButtonRow.appendChild(btn);

      const content = document.createElement("div");
      content.className = "collapsible-body guidelines-body practice-content";
      content.dataset.practice = id;
      content.hidden = true;
      content.innerHTML = html;
      practicesPanel.appendChild(content);

      btn.addEventListener("click", () => {
        const willOpen = content.hidden;
        content.hidden = !willOpen;
        btn.classList.toggle("active", willOpen);
        btn.setAttribute("aria-expanded", String(willOpen));
      });
    });
    practicesPanel.hidden = false;
  }

  // A snapshot of data/practices.md, used only if the fetch below fails —
  // chiefly when the page is opened straight from disk via file:// instead
  // of through a server, where a fetch of a local file is blocked by CORS
  // (every other data file in this app sidesteps that by loading via
  // <script src>, which isn't subject to the same restriction; Practices is
  // the one exception, specifically so the file stays plain, fetchable
  // markdown rather than JS, for editing — see data/practices.md). This
  // fallback won't reflect edits made to that file after being updated
  // here, but it's better than the whole panel silently vanishing.
  const DEFAULT_PRACTICES_MD = `
# Simple Rhyme

1. Say the word shown on count 4. On count 8, come up with your own rhyme.
   - **Level 2:** Think of 2 words and choose the second one.
2. If you can't think of any, say a nonsense rhyme and go back to it after the practice has ended.

# Single Word

1. Practice level 1, 2 or 3 with single words.
   - **Level 2:** Invert. Say your own rhyme first.
2. Investigate where you get stuck and focus on one specific area at a time.

# General Practice Tips

1. Actively make a choice on the level of privacy. Window open? Closed? At home or in the park? Would I like to rent a studio?
   - Others being able to hear us while we practice significantly affects our learning process. We can engage with this part of the process, but it's better when it's done as a conscious choice. Otherwise subconscious anxiety might be negatively influencing your practice and might even cause you to stop practicing entirely!
2. Are you judging yourself? Do you allow yourself to feel and accept these judgements? Once accepted, they become easier to deal with.
   - I found myself judging myself for using English words while freestyling in Dutch. I found the judgement, took a minute to feel it. And then decided I actually didn't mind the occasional English word showing up in my practice.
3. If you find yourself doing other things while practicing, see if you can still practice without doing those things.
   - Writing them on a to-do list might help.
`;
  fetch("data/practices.md")
    .then((res) => (res.ok ? res.text() : Promise.reject(new Error("practices.md not found"))))
    .then((text) => renderPractices(parsePracticesMarkdown(text)))
    .catch(() => renderPractices(parsePracticesMarkdown(DEFAULT_PRACTICES_MD)));

  // Color scheme: swaps the CSS custom properties in data/styles.css by
  // setting data-theme on <html>. The inline snippet in <head> applies the
  // saved value before first paint to avoid a flash of the default theme;
  // this is what keeps it in sync afterwards and handles clicks.
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", currentTheme);
    themeSwatches.forEach((btn) => {
      const active = btn.dataset.theme === currentTheme;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }
  themeSwatches.forEach((btn) => {
    btn.addEventListener("click", () => {
      currentTheme = btn.dataset.theme;
      applyTheme();
      saveSettings();
    });
  });

  // Share this link with friends. WhatsApp and Facebook both have simple
  // web share intents that just take the URL/text directly. Instagram has
  // no equivalent for arbitrary links, so instead we copy the link to the
  // clipboard and send the user to Instagram to paste it themselves
  // (bio, story, or DM) — window.open is called synchronously in the click
  // handler (before the async clipboard write resolves) so it isn't
  // treated as a popup and blocked.
  let shareStatusTimeout = null;
  function showShareStatus(msg) {
    shareStatus.textContent = msg;
    clearTimeout(shareStatusTimeout);
    shareStatusTimeout = setTimeout(() => { shareStatus.textContent = ""; }, 5000);
  }
  // The title attribute gives hover/focus users a native tooltip, but that
  // never fires from a tap on touch devices — a click needs to surface the
  // same message explicitly.
  infoBtn.addEventListener("click", () => {
    showShareStatus(infoBtn.title);
  });
  // Surface the same feature-support reminder the first time someone heads
  // to file a bug/feature request, so they see it before reporting what
  // might just be a known non-English gap — but only once, ever, so it
  // doesn't nag on every report.
  bugReportBtn.addEventListener("click", () => {
    if (bugReportNoticeShown) return;
    bugReportNoticeShown = true;
    showShareStatus(infoBtn.title);
    saveSettings();
  });
  shareWhatsappBtn.addEventListener("click", () => {
    const text = `Check out RhymeJoy — rhyme pairs to freestyle to: ${location.href}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  });
  shareFacebookBtn.addEventListener("click", () => {
    window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(location.href)}`, "_blank", "noopener,noreferrer");
  });
  shareInstagramBtn.addEventListener("click", () => {
    window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(location.href)
        .then(() => showShareStatus("Link copied — Instagram doesn't support sharing links directly, so paste it into your bio, story, or a DM."))
        .catch(() => showShareStatus("Couldn't copy the link automatically — copy it from your address bar to share it on Instagram."));
    } else {
      showShareStatus("Copy the link from your address bar to share it on Instagram — direct link sharing isn't supported there.");
    }
  });

  // Practice timer — a fixed top-left overlay (see the CSS comment on
  // .timer-panel), on top of everything else including "Hide UI". timerMode,
  // timerLoop, timerDurationMinutes and timerDurationUnit are declared up
  // near timerSound/timerVolume and persisted the same way — they're
  // preferences. The rest here is deliberately NOT persisted: like Hide UI
  // and reveal mode, you want a clean slate on a fresh visit rather than
  // resuming mid-countdown or with a stale queue. Durations are in whatever
  // timerDurationUnit says (what the 6 buttons offer and what a built
  // sequence is made of); the countdown itself still ticks in seconds
  // internally so it can show MM:SS.
  let timerVisible = false;
  let timerQueuedMinutes = []; // being built in multi mode, pre-Confirm
  let timerRunningNow = false;
  let timerIntervalId = null;
  let timerActiveQueue = [];
  let timerQueueIndex = 0;
  let timerRemainingSeconds = 0;

  function updateShowTimerBtnUI() {
    timerPanel.hidden = !timerVisible;
    timerOptionsGroup.hidden = !timerVisible;
    showTimerBtn.textContent = timerVisible ? "Hide timer" : "Show timer";
    // On narrow screens the timer becomes a bottom sheet (see the mobile
    // media query in styles.css) — this reserves room below the pairs so it
    // doesn't sit on top of the last one.
    document.body.classList.toggle("timer-open", timerVisible);
  }
  showTimerBtn.addEventListener("click", () => {
    primeTimerAudio(); // first real click in the timer UI — best chance to unlock audio on mobile
    timerVisible = !timerVisible;
    updateShowTimerBtnUI();
  });
  // The panel's own ✕ only ever appears while the panel is visible, so
  // delegating to showTimerBtn's click (rather than duplicating its body)
  // always lands on the hide branch of its toggle.
  timerCloseBtn.addEventListener("click", () => showTimerBtn.click());

  function updateTimerModeUI() {
    timerModePills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.timerMode === timerMode);
    });
    const isMulti = timerMode === "multi";
    timerSequenceEl.hidden = !isMulti;
    timerMultiActions.hidden = !isMulti;
    renderTimerSquares(timerSequenceEl, timerQueuedMinutes, -1);
  }
  timerModePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (timerRunningNow) return; // don't let a mode switch pull the rug out mid-countdown
      timerMode = btn.dataset.timerMode;
      timerQueuedMinutes = []; // switching modes starts the sequence builder over
      updateTimerModeUI();
      saveSettings();
    });
  });

  // "m" or "s" depending on timerDurationUnit — shared by the duration
  // buttons/inputs and the sequence squares so they always agree.
  function timerUnitSuffix() {
    return timerDurationUnit === "seconds" ? "s" : "m";
  }

  // Renders a row of duration squares — reused for both the multi-mode
  // sequence builder (activeIndex -1, nothing marked done) and the running
  // view (the in-progress item highlighted, earlier ones dimmed as done).
  function renderTimerSquares(container, minutes, activeIndex) {
    const suffix = timerUnitSuffix();
    container.innerHTML = minutes.map((m, i) => {
      const cls = i === activeIndex ? "active" : i < activeIndex ? "done" : "";
      return `<div class="timer-square ${cls}">${m}${suffix}</div>`;
    }).join("");
  }

  // Keeps the 6 duration buttons' labels/data-minutes and the matching
  // Advanced-panel number inputs in sync with timerDurationMinutes, whether
  // it just changed via an input or was restored from localStorage. The
  // buttons' values are always in timerDurationUnit — minutes or seconds —
  // and startCurrentTimerItem is what actually converts them to seconds.
  function applyTimerDurations() {
    const suffix = timerUnitSuffix();
    timerDurationBtns.forEach((btn, i) => {
      const m = timerDurationMinutes[i];
      btn.dataset.minutes = m;
      btn.textContent = `${m}${suffix}`;
    });
    timerDurationInputs.forEach((input, i) => {
      input.value = timerDurationMinutes[i];
    });
  }
  timerDurationInputs.forEach((input, i) => {
    input.addEventListener("change", () => {
      const parsed = parseInt(input.value, 10);
      const clamped = Number.isFinite(parsed) ? Math.min(180, Math.max(1, parsed)) : timerDurationMinutes[i];
      timerDurationMinutes[i] = clamped;
      applyTimerDurations();
      saveSettings();
    });
    input.addEventListener("focus", () => input.select());
  });

  function updateTimerDurationUnitUI() {
    timerDurationUnitPills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.timerDurationUnit === timerDurationUnit);
    });
    applyTimerDurations();
    // Re-label any squares already on screen (a queued multi-mode sequence,
    // or the running view) so they stay in sync instead of showing a stale unit.
    renderTimerSquares(timerSequenceEl, timerQueuedMinutes, -1);
    if (timerMode === "multi" && timerRunningNow) {
      renderTimerSquares(timerRunningSequenceEl, timerActiveQueue, timerQueueIndex);
    }
  }
  timerDurationUnitPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      timerDurationUnit = btn.dataset.timerDurationUnit;
      updateTimerDurationUnitUI();
      saveSettings();
    });
  });

  function formatMinSec(totalSeconds) {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  // Three deliberately different-sounding endings via Web Audio rather than
  // audio files — keeps the timer fully self-contained/offline like the
  // rest of the app (see simpleDefinitionOf's WORDNET_DEFS comment for the
  // same reasoning). Each is built from plain oscillator+gain "notes"; peak
  // gain is scaled by timerVolume (0..1) so the volume slider actually
  // affects loudness rather than just clipping.
  // A single AudioContext, created (or resumed) lazily the first time any
  // timer control is touched — and reused for every sound after that,
  // including the one triggered from setInterval when a countdown hits
  // zero. Mobile browsers only allow *creating/resuming* an AudioContext
  // synchronously inside a real user-gesture handler (a click); a fresh
  // `new AudioContext()` made later from a timer callback — which is what
  // the old code did on every play — gets silently blocked on phones even
  // though desktop Chrome tolerates it once the page has seen any click.
  // Reusing an already-running context sidesteps that: only the context's
  // *creation* needs a gesture, not each sound scheduled on it afterwards.
  let sharedAudioCtx = null;
  function primeTimerAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
      if (sharedAudioCtx.state === "suspended") sharedAudioCtx.resume().catch(() => {});
    } catch (e) {
      // Web Audio unavailable — playTimerSound's own try/catch covers playback
    }
  }

  function playTimerSound() {
    try {
      const ctx = sharedAudioCtx;
      if (!ctx) return; // never primed by a gesture (e.g. Web Audio blocked) — skip silently
      const now = ctx.currentTime;
      const note = (freq, start, attack, decay, peak, type) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type || "sine";
        osc.frequency.value = freq;
        const t0 = now + start;
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(peak * timerVolume, t0 + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + attack + decay + 0.05);
      };
      if (timerSound === "bell") {
        // A single resonant tone (fundamental + two quiet overtones) with a
        // long decay — sustained and warm, not bright/percussive.
        note(523, 0, 0.01, 1.8, 0.32);
        note(1046, 0, 0.01, 1.4, 0.14);
        note(1568, 0, 0.01, 1.0, 0.08);
      } else if (timerSound === "beep") {
        // Three flat, punchy square-wave beeps — digital/alarm-clock, the
        // most utilitarian and attention-grabbing of the three.
        note(660, 0, 0.005, 0.25, 0.22, "square");
        note(660, 0.45, 0.005, 0.25, 0.22, "square");
        note(660, 0.9, 0.005, 0.25, 0.22, "square");
      } else {
        // "chime" (default): two bright ascending sine notes.
        note(880, 0, 0.05, 0.9, 0.3);
        note(1320, 0.35, 0.05, 0.9, 0.3);
      }
    } catch (e) {
      // Web Audio unavailable/blocked — the visual countdown already shows completion
    }
  }

  function updateTimerSoundUI() {
    timerSoundPills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.timerSound === timerSound);
    });
  }
  timerSoundPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      primeTimerAudio();
      timerSound = btn.dataset.timerSound;
      updateTimerSoundUI();
      saveSettings();
      playTimerSound(); // instant feedback so picking between the 3 is actually usable
    });
  });
  timerSoundPreviewBtn.addEventListener("click", () => {
    primeTimerAudio();
    playTimerSound();
  });

  function updateTimerVolumeUI() {
    const pct = Math.round(timerVolume * 100);
    timerVolumeSlider.value = String(pct);
    timerVolumeValue.textContent = `${pct}%`;
  }
  timerVolumeSlider.addEventListener("input", () => {
    timerVolume = clamp(parseInt(timerVolumeSlider.value, 10), 0, 100) / 100;
    updateTimerVolumeUI();
  });
  timerVolumeSlider.addEventListener("change", () => {
    primeTimerAudio();
    saveSettings();
    playTimerSound(); // hear the level you landed on
  });

  function stopTimerInterval() {
    if (timerIntervalId) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
  }

  // Returns to the setup UI (mode pills + the 6 duration buttons, and in
  // multi mode the sequence builder) without clearing timerQueuedMinutes, so
  // a manual stop or a finished non-looping run can just be re-Confirmed to
  // replay it.
  function returnToTimerPicker() {
    stopTimerInterval();
    timerRunningNow = false;
    timerRunningEl.hidden = true;
    timerSetup.hidden = false;
    updateTimerSizeUI();
  }

  // Big size only kicks in while a countdown is actually running — the
  // setup UI (duration buttons, multi-timer builder) stays a normal bottom
  // bar, so picking a time doesn't need a full-screen panel.
  function updateTimerSizeUI() {
    timerSizePills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.timerSize === timerSize);
    });
    document.body.classList.toggle("timer-big", timerSize === "big" && timerRunningNow);
  }
  timerSizePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      timerSize = btn.dataset.timerSize;
      updateTimerSizeUI();
      saveSettings();
    });
  });

  function tickTimer() {
    timerRemainingSeconds--;
    if (timerRemainingSeconds > 0) {
      timerCountdownEl.textContent = formatMinSec(timerRemainingSeconds);
      return;
    }
    stopTimerInterval();
    playTimerSound();
    timerQueueIndex++;
    if (timerQueueIndex >= timerActiveQueue.length) {
      // timerLoop is only exposed via the ∞ button, which is hidden outside
      // multi mode (see timerMultiActions in updateTimerModeUI) — without
      // this mode check, enabling it in multi and then switching to simple
      // makes simple loop forever with no visible control to turn it off.
      if (timerLoop && timerMode === "multi") {
        timerQueueIndex = 0;
      } else {
        returnToTimerPicker();
        return;
      }
    }
    startCurrentTimerItem();
  }

  function startCurrentTimerItem() {
    timerRemainingSeconds = timerActiveQueue[timerQueueIndex] * (timerDurationUnit === "seconds" ? 1 : 60);
    timerCountdownEl.textContent = formatMinSec(timerRemainingSeconds);
    // Simple mode is just one bare countdown — no sequence, so no point
    // showing a single square for it.
    if (timerMode === "multi") renderTimerSquares(timerRunningSequenceEl, timerActiveQueue, timerQueueIndex);
    timerIntervalId = setInterval(tickTimer, 1000);
  }

  // 7 alternate entrance/motion animations (see the matching flash-*
  // keyframes in styles.css), one picked at random per flash so the
  // wordart doesn't roll in the same way every time a timer starts.
  const PRACTICE_FLASH_ROLLINS = ["glow", "slide", "flicker", "wipe", "glitch", "zoom", "flip"];
  // 7 alternate visual looks (see the matching .style-* rules in
  // styles.css) — a second, independent axis from the rollin above, so the
  // two combine for up to 49 distinct flashes. These only ever touch CSS
  // properties the rollin keyframes don't animate (background, border,
  // font, text-stroke, decoration, ...), never opacity/transform/color/
  // text-shadow/filter/clip-path, so the two layers can't fight over the
  // same property mid-animation.
  const PRACTICE_FLASH_STYLES = ["outline", "mono", "card", "underline", "italic", "wide", "neon"];
  // Retriggerable via the classList remove/reflow/add dance since the CSS
  // animation's "forwards" fill would otherwise leave it stuck invisible
  // (not "not yet started") on a second call.
  function flashPracticeWordart() {
    practiceFlashEl.classList.remove(
      "show",
      ...PRACTICE_FLASH_ROLLINS.map((s) => `flash-${s}`),
      ...PRACTICE_FLASH_STYLES.map((s) => `style-${s}`)
    );
    void practiceFlashEl.offsetWidth;
    const rollin = PRACTICE_FLASH_ROLLINS[Math.floor(Math.random() * PRACTICE_FLASH_ROLLINS.length)];
    const style = PRACTICE_FLASH_STYLES[Math.floor(Math.random() * PRACTICE_FLASH_STYLES.length)];
    practiceFlashEl.classList.add("show", `flash-${rollin}`, `style-${style}`);
  }

  function startTimerQueue(queue) {
    if (queue.length === 0) return;
    flashPracticeWordart();
    timerActiveQueue = queue;
    timerQueueIndex = 0;
    timerRunningNow = true;
    timerSetup.hidden = true;
    timerRunningEl.hidden = false;
    timerRunningSequenceEl.hidden = timerMode !== "multi";
    if (timerMode !== "multi") timerRunningSequenceEl.innerHTML = ""; // clear any squares left from a prior multi-mode run
    updateTimerSizeUI();
    startCurrentTimerItem();
  }

  timerDurationBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      primeTimerAudio();
      const minutes = Number(btn.dataset.minutes);
      if (timerMode === "simple") {
        startTimerQueue([minutes]);
      } else {
        timerQueuedMinutes.push(minutes);
        renderTimerSquares(timerSequenceEl, timerQueuedMinutes, -1);
      }
    });
  });

  timerReturnBtn.addEventListener("click", () => {
    timerQueuedMinutes.pop();
    renderTimerSquares(timerSequenceEl, timerQueuedMinutes, -1);
  });

  timerLoopBtn.addEventListener("click", () => {
    timerLoop = !timerLoop;
    timerLoopBtn.classList.toggle("active", timerLoop);
    saveSettings();
  });

  timerConfirmBtn.addEventListener("click", () => {
    primeTimerAudio();
    startTimerQueue([...timerQueuedMinutes]);
  });

  // The countdown number is itself the stop control — no separate button.
  timerCountdownEl.addEventListener("click", returnToTimerPicker);

  // Practice metronome — one of the music-player sources (see
  // updatePlaylistSource above), shown/hidden by the same source select as
  // Spotify/YouTube/Local Beats rather than its own toggle. metronomeBpm is
  // declared up near timerVolume and persisted the same way; whether it's
  // currently playing is deliberately NOT persisted, same reasoning as
  // timerRunningNow — a fresh visit shouldn't resume mid-tick.
  let metronomeRunning = false;

  function updateMetronomeBpmUI() {
    metronomeBpmSlider.value = String(metronomeBpm);
    metronomeBpmValue.textContent = `${metronomeBpm} BPM`;
  }

  function updateMetronomeVolumeUI() {
    const pct = Math.round(metronomeVolume * 100);
    metronomeVolumeSlider.value = String(pct);
    metronomeVolumeValue.textContent = `${pct}%`;
  }
  metronomeVolumeSlider.addEventListener("input", () => {
    metronomeVolume = clamp(parseInt(metronomeVolumeSlider.value, 10), 0, 100) / 100;
    updateMetronomeVolumeUI();
  });
  metronomeVolumeSlider.addEventListener("change", saveSettings);

  // A short click at an explicit audio-clock time (not "now") — see
  // metronomeScheduler below for why that matters. Reuses sharedAudioCtx
  // (see primeTimerAudio/playTimerSound above) rather than spinning up a
  // second AudioContext. Emphasis beats (first beat of every N, see the
  // emphasis pills below) are louder and a different pitch so they're
  // audibly distinct, not just louder.
  function playMetronomeTickAt(time, isEmphasis) {
    try {
      const ctx = sharedAudioCtx;
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = isEmphasis ? 1500 : 1000;
      const peak = 0.25 * metronomeVolume * (isEmphasis ? 1.5 : 1);
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(peak, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start(time);
      osc.stop(time + 0.06);
    } catch (e) {
      // Web Audio unavailable/blocked — the beat dot still pulses visually
    }
  }

  // Remove/reflow/add so the CSS transition actually retriggers on every
  // beat instead of only firing once (same dance as flashPracticeWordart).
  function pulseMetronomeBeat(isEmphasis) {
    metronomeBeatEl.classList.remove("pulse");
    void metronomeBeatEl.offsetWidth;
    metronomeBeatEl.classList.add("pulse");
    metronomeBeatEl.classList.toggle("pulse-emphasis", !!isEmphasis);
  }

  // Beats are scheduled on the Web Audio clock (ctx.currentTime), not fired
  // straight from setInterval. setInterval only guarantees "no earlier
  // than" — under any main-thread jank (layout, GC, the practice canvas
  // repainting) its callback can land late, and the old code used that late
  // timestamp as the tick's own start time. That doesn't just shift the
  // beat, it can also land two ticks close enough together that their
  // square waves overlap out of phase and partially cancel, so one beat
  // comes out noticeably softer than the rest. Scheduling ahead of time off
  // the audio clock (the standard "lookahead scheduler" pattern) keeps
  // every beat's start time exact regardless of when the JS timer fires.
  const METRONOME_LOOKAHEAD = 0.1; // seconds to schedule ahead of audio-now
  const METRONOME_SCHEDULER_PERIOD_MS = 25; // how often we check the lookahead window
  let nextMetronomeTickTime = 0; // ctx.currentTime seconds
  let metronomeBeatIndex = 0; // counts up within the current emphasis group
  let metronomeSchedulerId = null;

  function metronomeScheduler() {
    const ctx = sharedAudioCtx;
    if (!ctx) return;
    while (nextMetronomeTickTime < ctx.currentTime + METRONOME_LOOKAHEAD) {
      const time = nextMetronomeTickTime;
      const isEmphasis = metronomeEmphasisEvery > 0 && metronomeBeatIndex % metronomeEmphasisEvery === 0;
      playMetronomeTickAt(time, isEmphasis);
      setTimeout(() => pulseMetronomeBeat(isEmphasis), Math.max(0, (time - ctx.currentTime) * 1000));
      metronomeBeatIndex++;
      nextMetronomeTickTime += 60 / metronomeBpm; // reads live BPM, so slider drags apply to the next beat
    }
  }

  function stopMetronome() {
    if (metronomeSchedulerId) {
      clearInterval(metronomeSchedulerId);
      metronomeSchedulerId = null;
    }
    metronomeRunning = false;
    metronomeToggleBtn.textContent = "Start";
  }

  function startMetronome() {
    primeTimerAudio();
    metronomeRunning = true;
    metronomeToggleBtn.textContent = "Stop";
    metronomeBeatIndex = 0;
    nextMetronomeTickTime = sharedAudioCtx ? sharedAudioCtx.currentTime : 0;
    metronomeScheduler(); // schedules (and plays) beat 1 right away
    metronomeSchedulerId = setInterval(metronomeScheduler, METRONOME_SCHEDULER_PERIOD_MS);
  }

  metronomeBpmSlider.addEventListener("input", () => {
    metronomeBpm = clamp(parseInt(metronomeBpmSlider.value, 10), 40, 240);
    updateMetronomeBpmUI();
    // No re-timing needed: metronomeScheduler reads metronomeBpm live when
    // it computes each next beat, so a drag while playing takes effect on
    // the next not-yet-scheduled beat (within METRONOME_LOOKAHEAD seconds).
  });
  metronomeBpmSlider.addEventListener("change", saveSettings);

  function updateMetronomeEmphasisUI() {
    metronomeEmphasisPills.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.emphasis) === metronomeEmphasisEvery);
    });
  }
  metronomeEmphasisPills.forEach((btn) => {
    btn.addEventListener("click", () => {
      metronomeEmphasisEvery = Number(btn.dataset.emphasis);
      updateMetronomeEmphasisUI();
      metronomeBeatIndex = 0; // realign so the new grouping's downbeat lands on the next beat
      saveSettings();
    });
  });

  metronomeToggleBtn.addEventListener("click", () => {
    if (metronomeRunning) {
      stopMetronome();
    } else {
      startMetronome();
    }
  });

  // Notepad — a floating text editor (see .notepad-panel in styles.css) for
  // jotting bars/word ideas mid-practice. Its content is deliberately kept
  // in its own localStorage key rather than folded into the settings blob:
  // saveSettings() re-serializes the *entire* settings object on every
  // change, which would mean re-stringifying however much text is in the
  // notepad on every unrelated pill click too. Open/closed state, like the
  // timer's and metronome's, is NOT persisted — a fresh visit starts closed.
  const NOTEPAD_KEY = "rhymeflow:notepad";
  let notepadVisible = false;

  function loadNotepadText() {
    try {
      return localStorage.getItem(NOTEPAD_KEY) || "";
    } catch (e) {
      return "";
    }
  }
  function saveNotepadText(text) {
    try {
      localStorage.setItem(NOTEPAD_KEY, text);
    } catch (e) {
      // storage full or unavailable (e.g. private browsing) — same as
      // saveSettings, notes just won't persist
    }
  }

  function updateShowNotepadUI() {
    notepadPanel.hidden = !notepadVisible;
    showNotepadBtn.textContent = notepadVisible ? "Hide notepad" : "Show notepad";
  }
  showNotepadBtn.addEventListener("click", () => {
    notepadVisible = !notepadVisible;
    updateShowNotepadUI();
    if (notepadVisible) notepadTextarea.focus();
  });
  // Same close-button delegation as timerCloseBtn above.
  notepadCloseBtn.addEventListener("click", () => showNotepadBtn.click());

  notepadTextarea.addEventListener("input", () => saveNotepadText(notepadTextarea.value));

  notepadDownloadBtn.addEventListener("click", () => {
    if (!notepadTextarea.value) return;
    const blob = new Blob([notepadTextarea.value], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MIRbeat-notepad-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  // Armed by one click, fired by a second within 4s — same no-native-
  // confirm() reasoning as resetSettingsBtn below: losing a chunk of
  // written notes to a misclick is exactly the kind of thing worth a beat
  // of friction.
  let notepadClearArmed = false;
  let notepadClearArmTimeout = null;
  notepadClearBtn.addEventListener("click", () => {
    if (!notepadClearArmed) {
      notepadClearArmed = true;
      notepadClearBtn.textContent = "Click again to clear";
      notepadClearArmTimeout = setTimeout(() => {
        notepadClearArmed = false;
        notepadClearBtn.textContent = "Clear";
      }, 4000);
      return;
    }
    clearTimeout(notepadClearArmTimeout);
    notepadClearArmed = false;
    notepadClearBtn.textContent = "Clear";
    notepadTextarea.value = "";
    saveNotepadText("");
    notepadTextarea.focus();
  });

  function parseCsv(text) {
    return text
      .split(/[,\n\r]+/)
      .map((w) => w.trim().toLowerCase())
      .filter((w) => /^[a-z]+$/.test(w));
  }

  function readCsvFile() {
    return new Promise((resolve, reject) => {
      const file = csvInput.files && csvInput.files[0];
      if (!file) {
        reject(new Error("Choose a CSV file first."));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(parseCsv(String(reader.result)));
      reader.onerror = () => reject(new Error("Could not read that file."));
      reader.readAsText(file);
    });
  }

  csvAddBtn.addEventListener("click", async () => {
    try {
      const words = await readCsvFile();
      if (words.length === 0) {
        csvStatus.textContent = "No valid words found in that CSV.";
        return;
      }
      csvWords = words;
      libraryMode = "add";
      csvStatus.textContent = `Added ${words.length} word(s) from your CSV to the ${LANG_META[currentLanguage].builtInCount}-word library.`
        + oovCsvWarning(currentLanguage);
      generate();
    } catch (e) {
      csvStatus.textContent = e.message;
    }
  });

  csvOnlyBtn.addEventListener("click", async () => {
    try {
      const words = await readCsvFile();
      if (words.length === 0) {
        csvStatus.textContent = "No valid words found in that CSV.";
        return;
      }
      csvWords = words;
      libraryMode = "only";
      csvStatus.textContent = `Using only your ${words.length} CSV word(s), built-in library disabled.`
        + oovCsvWarning(currentLanguage);
      generate();
    } catch (e) {
      csvStatus.textContent = e.message;
    }
  });

  csvResetBtn.addEventListener("click", () => {
    libraryMode = "builtin";
    csvWords = [];
    csvInput.value = "";
    csvStatus.textContent = `Using the built-in ${LANG_META[currentLanguage].builtInCount}-word library.`;
    generate();
  });

  // Matches parseCsv() above: plain lowercase words (a-z only, no header
  // row), separated by commas and/or line breaks — shown here as both, so
  // the format is obvious without needing separate instructions.
  const CSV_EXAMPLE_CONTENT = "cat,hat,bat,mat,sat,rat\nflow,glow,show,slow\nbright,light,night,sight\n";
  csvExampleBtn.addEventListener("click", () => {
    const blob = new Blob([CSV_EXAMPLE_CONTENT], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "example-word-list.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  const DICTIONARY_URL_BUILDERS = {
    en: (q) => `https://www.oxfordlearnersdictionaries.com/definition/english/${q}?q=${q}`,
    nl: (q) => `https://www.woorden.org/woord/${q}`,
    de: (q) => `https://www.duden.de/rechtschreibung/${q}`,
    fr: (q) => `https://www.larousse.fr/dictionnaires/francais/${q}`,
    es: (q) => `https://dle.rae.es/${q}`,
    it: (q) => `https://www.treccani.it/vocabolario/${q}`,
    cs: (q) => `https://prirucka.ujc.cas.cz/?slovo=${q}`,
  };
  function dictionaryUrl(word) {
    const q = encodeURIComponent(word.toLowerCase());
    const build = DICTIONARY_URL_BUILDERS[currentLanguage] || DICTIONARY_URL_BUILDERS.en;
    return build(q);
  }

  // WORDNET_DEFS (data/wordnet-data.js) is a synchronous, offline lookup —
  // no fetch involved, so "Simple Definition" never depends on a network
  // request or a third-party proxy.
  function simpleDefinitionOf(word) {
    return (typeof WORDNET_DEFS !== "undefined" && WORDNET_DEFS[word.toLowerCase()]) || null;
  }

  function renderWord(word, part) {
    const display = maskedDisplay(word, part);
    let inner;
    if (defStyle === "links") {
      inner = `<a class="word" data-pair-part="${part}" data-word="${word}" href="${dictionaryUrl(word)}" target="_blank" rel="noopener noreferrer">${display}</a>`;
    } else if (defStyle === "full") {
      inner = `<span class="word word-full" data-pair-part="${part}" data-word="${word}">${display}</span>`;
    } else if (defStyle === "delete") {
      inner = `<span class="word word-delete" data-pair-part="${part}" data-word="${word}">${display}</span>`;
    } else if (defStyle === "copy") {
      inner = `<span class="word word-copy" data-pair-part="${part}" data-word="${word}">${display}</span>`;
    } else {
      inner = `<span class="word word-simple" data-pair-part="${part}" data-word="${word}">${display}</span>`;
    }
    return `<div class="word-slot" data-pair-part="${part}">${inner}<div class="word-def" hidden></div></div>`;
  }

  function toggleSimpleDefinition(wordEl) {
    const slot = wordEl.closest(".word-slot");
    const defEl = slot.querySelector(".word-def");
    if (!defEl.hidden) {
      defEl.hidden = true;
      return;
    }
    revealSimpleDefinition(wordEl);
  }

  function revealSimpleDefinition(wordEl) {
    const slot = wordEl.closest(".word-slot");
    const defEl = slot.querySelector(".word-def");
    const def = simpleDefinitionOf(wordEl.dataset.word);
    defEl.textContent = def || "No definition found.";
    defEl.hidden = false;
  }

  // Full definition: opens the real Oxford page in an actual popup window
  // (not fetched/embedded — Oxford blocks both cross-origin reads and
  // framing), then closes it on the next keypress. That keypress has to
  // land on this page to be seen — if the popup window itself has focus,
  // its content is a separate origin we have no access to, so we can't
  // observe keystrokes typed there directly.
  let openDefPopup = null;
  function popupKeydownHandler() {
    if (openDefPopup && !openDefPopup.closed) openDefPopup.close();
    openDefPopup = null;
    document.removeEventListener("keydown", popupKeydownHandler);
  }
  function openFullDefinitionPopup(word) {
    if (openDefPopup && !openDefPopup.closed) {
      openDefPopup.close();
      document.removeEventListener("keydown", popupKeydownHandler);
    }
    openDefPopup = window.open(dictionaryUrl(word), "rhymeDefPopup", "width=480,height=640");
    if (!openDefPopup) return; // popup blocked by the browser
    document.addEventListener("keydown", popupKeydownHandler);
  }

  function langPillLabel(lang) {
    const btn = document.querySelector(`.lang-pill[data-lang="${lang}"]`);
    return btn ? btn.textContent : lang;
  }

  function updateDeletedStatus() {
    const n = deletedWordSets[currentLanguage].size;
    deletedWordsSection.hidden = n === 0;
    deletedStatus.textContent = n === 0
      ? "No words deleted yet."
      : `${n} word${n === 1 ? "" : "s"} deleted for ${langPillLabel(currentLanguage)}.`;
  }

  // Word-deletion mode: flags the clicked word so it never comes up again
  // (see filterPool/sensitiveWordsInScope), then removes just that pair
  // card from the page — deliberately NOT a generate() call, so the rest of
  // what's currently on screen stays exactly as it was.
  function handleWordDeletion(wordEl) {
    const word = wordEl.dataset.word;
    deletedWordSets[currentLanguage].add(word);
    saveSettings();
    updateDeletedStatus();
    currentPairs = currentPairs.filter((p) => p.a !== word && p.b !== word);
    const card = wordEl.closest(".pair-card");
    if (card) card.remove();
    if (pairsContainer.children.length === 0) {
      pairsContainer.innerHTML = `<div class="empty-state">No rhyme pairs could be made with the current word list and settings. Try enabling more rhyme types, or add more words.</div>`;
      countInfo.textContent = "";
    } else {
      updateCountInfo(pairsContainer.children.length, selectedCount);
    }
  }

  // Copy-rhyme-pair mode: clicking either word copies the whole pair (e.g.
  // "cat / hat") to the clipboard so it can be pasted elsewhere without
  // retyping. Feedback goes in that word's own .word-def slot — the same
  // spot Simple Definition uses — since it's already there per word and
  // won't shift the layout.
  function handleCopyRhymePair(wordEl) {
    const card = wordEl.closest(".pair-card");
    if (!card) return;
    const text = [...card.querySelectorAll(".word-copy")].map((el) => el.dataset.word).join(" / ");
    const slot = wordEl.closest(".word-slot");
    const defEl = slot.querySelector(".word-def");
    const showFeedback = (msg) => {
      defEl.textContent = msg;
      defEl.hidden = false;
      clearTimeout(defEl._copyFeedbackTimeout);
      defEl._copyFeedbackTimeout = setTimeout(() => { defEl.hidden = true; }, 2000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showFeedback(`Copied "${text}"`))
        .catch(() => showFeedback(`Couldn't copy — "${text}"`));
    } else {
      showFeedback(`Copy not supported — "${text}"`);
    }
  }

  pairsContainer.addEventListener("click", (e) => {
    const deleteWord = e.target.closest(".word-delete");
    if (deleteWord) {
      handleWordDeletion(deleteWord);
      return;
    }
    const copyWord = e.target.closest(".word-copy");
    if (copyWord) {
      handleCopyRhymePair(copyWord);
      return;
    }
    const simpleWord = e.target.closest(".word-simple");
    if (simpleWord) {
      toggleSimpleDefinition(simpleWord);
      return;
    }
    const fullWord = e.target.closest(".word-full");
    if (fullWord) {
      openFullDefinitionPopup(fullWord.dataset.word);
    }
  });

  function setDefStyleUI() {
    defStylePills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.defStyle === defStyle);
    });
    showAllDefsRow.hidden = defStyle !== "simple";
  }

  defStylePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      defStyle = btn.dataset.defStyle;
      setDefStyleUI();
      renderPairs(currentPairs, selectedCount);
      saveSettings();
    });
  });

  showAllDefsBtn.addEventListener("click", () => {
    pairsContainer.querySelectorAll(".word-simple").forEach(revealSimpleDefinition);
  });

  downloadDeletedBtn.addEventListener("click", () => {
    const words = [...deletedWordSets[currentLanguage]];
    if (words.length === 0) return;
    const blob = new Blob([words.join(",\n") + "\n"], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `deleted-words-${currentLanguage}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  clearDeletedBtn.addEventListener("click", () => {
    deletedWordSets[currentLanguage].clear();
    saveSettings();
    updateDeletedStatus();
  });

  // Wipes every persisted preference (theme, timer settings, deleted words,
  // syllable range, etc.) back to the app's built-in defaults and reloads,
  // which is simpler and less error-prone than resetting each in-memory
  // variable and its UI by hand. Armed by one click, fired by a second
  // within 4s, so a single misclick can't nuke all settings at once — this
  // app avoids native confirm() dialogs elsewhere, so the button itself
  // carries the confirmation instead.
  let resetSettingsArmed = false;
  let resetSettingsArmTimeout = null;
  resetSettingsBtn.addEventListener("click", () => {
    if (!resetSettingsArmed) {
      resetSettingsArmed = true;
      resetSettingsBtn.textContent = "Click again to confirm";
      resetSettingsStatus.textContent = "This will reset every setting (theme, timer, deleted words, and more) to its default.";
      resetSettingsArmTimeout = setTimeout(() => {
        resetSettingsArmed = false;
        resetSettingsBtn.textContent = "Reset default settings";
        resetSettingsStatus.textContent = "";
      }, 4000);
      return;
    }
    clearTimeout(resetSettingsArmTimeout);
    localStorage.removeItem(SETTINGS_KEY);
    location.reload();
  });

  function updateCountInfo(shown, requested) {
    if (shown < requested) {
      countInfo.textContent = `Showing ${shown} of the ${requested} requested — that's all the word list supports with these settings.`;
    } else {
      countInfo.textContent = `${shown} pairs`;
    }
  }

  // Collab mode: each freshly generated batch is split into contiguous
  // per-person turns sized to the explicit collabPairsPerTurn dropdown
  // (not derived from selectedCount/collabCount). collabPerson/
  // collabOffset are deliberately module-level (not reset per batch) so
  // that when a batch doesn't divide evenly, the in-progress turn carries
  // into the next generate() call instead of restarting at person 1 —
  // requested explicitly: turns should stay contiguous across refreshes.
  const COLLAB_COLORS = [
    "#e6194b", "#3cb44b", "#4363d8", "#f58231",
    "#911eb4", "#2f9e9e", "#cf3f9e", "#8b5a2b",
  ];
  let collabPerson = 0;
  let collabOffset = 0;

  function resetCollabRotation() {
    collabPerson = 0;
    collabOffset = 0;
  }

  function assignCollabColors(pairs) {
    const chunkSize = collabPairsPerTurn;
    for (const p of pairs) {
      p.collabPerson = collabPerson;
      collabOffset++;
      if (collabOffset >= chunkSize) {
        collabOffset = 0;
        collabPerson = (collabPerson + 1) % collabCount;
      }
    }
  }

  function updateCollabOptionsUI() {
    collabOptionsRow.hidden = !collabToggle.checked;
    collabPairsPerTurnRow.hidden = !collabToggle.checked;
    collabCountInput.value = String(collabCount);
    collabPairsPerTurnSelect.value = String(collabPairsPerTurn);
    collabSwatches.innerHTML = "";
    for (let i = 0; i < collabCount; i++) {
      const dot = document.createElement("span");
      dot.className = "collab-swatch";
      dot.style.background = COLLAB_COLORS[i % COLLAB_COLORS.length];
      dot.textContent = String(i + 1);
      collabSwatches.appendChild(dot);
    }
  }

  collabToggle.addEventListener("change", () => {
    updateCollabOptionsUI();
    resetCollabRotation();
    if (collabToggle.checked) assignCollabColors(currentPairs);
    renderPairs(currentPairs, selectedCount);
    saveSettings();
  });

  collabCountInput.addEventListener("change", () => {
    collabCount = clamp(parseInt(collabCountInput.value, 10) || COLLAB_MIN, COLLAB_MIN, COLLAB_MAX);
    updateCollabOptionsUI();
    resetCollabRotation();
    if (collabToggle.checked) {
      assignCollabColors(currentPairs);
      renderPairs(currentPairs, selectedCount);
    }
    saveSettings();
  });

  collabPairsPerTurnSelect.addEventListener("change", () => {
    collabPairsPerTurn = clamp(
      parseInt(collabPairsPerTurnSelect.value, 10) || COLLAB_PAIRS_PER_TURN_MIN,
      COLLAB_PAIRS_PER_TURN_MIN,
      COLLAB_PAIRS_PER_TURN_MAX
    );
    updateCollabOptionsUI();
    resetCollabRotation();
    if (collabToggle.checked) {
      assignCollabColors(currentPairs);
      renderPairs(currentPairs, selectedCount);
    }
    saveSettings();
  });

  function renderPairs(pairs, requested) {
    pairsContainer.innerHTML = "";
    if (pairs.length === 0) {
      pairsContainer.innerHTML = `<div class="empty-state">No rhyme pairs could be made with the current word list and settings. Try enabling more rhyme types, or add more words.</div>`;
      countInfo.textContent = "";
      return;
    }
    const showCollab = collabToggle.checked;
    pairs.forEach((p, idx) => {
      const card = document.createElement("div");
      card.className = "pair-card";
      const hasCollabColor = showCollab && typeof p.collabPerson === "number";
      if (hasCollabColor) {
        card.classList.add("collab-pair");
        card.style.setProperty("--collab-color", COLLAB_COLORS[p.collabPerson % COLLAB_COLORS.length]);
      }
      // "perfect" is the only type possible while slant rhymes are off, so
      // labeling every card with it is just noise — only show it once slant
      // is enabled and a card could plausibly be either type.
      const showType = p.type !== "perfect" || activeTypes.has("slant");
      card.innerHTML = `
        <div class="pair-idx">${String(idx + 1).padStart(2, "0")}</div>
        <div class="pair-words">
          ${renderWord(p.a, "a")}
          <span class="tie">&harr;</span>
          ${renderWord(p.b, "b")}
        </div>
        ${showType ? `<div class="meta"><span class="type-chip ${p.type}">${p.type}</span></div>` : ""}
      `;
      pairsContainer.appendChild(card);
    });
    updateCountInfo(pairs.length, requested);
  }

  function generate(scroll) {
    // Keep the "slant enabled" preference across language switches (so it's
    // back on when the user returns to English), but don't act on it while
    // the toggle is hidden for a language that doesn't support it.
    const types = [...activeTypes].filter((t) => t !== "slant" || slantDbForCurrentLanguage());
    const getKey = LANGS[currentLanguage].getKey;
    const pairs = sensitiveWordMode === "only"
      ? generateSensitiveOnlyPairs(types, getKey)
      : generatePairs(activeWordList(), selectedCount, types, getKey, slantDbForCurrentLanguage(), slantRatio);
    currentPairs = pairs;
    if (collabToggle.checked) assignCollabColors(pairs);
    renderPairs(pairs, selectedCount);
    if (scroll) scrollToResults();
  }

  function scrollToResults() {
    const target = pairsContainer.firstElementChild || pairsContainer;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  refreshBtnTop.addEventListener("click", () => generate(true));
  refreshBtnBottom.addEventListener("click", () => generate(true));

  // Auto-refresh: regenerates rhymes on a timer so this can run hands-free
  // (e.g. alongside "Hide UI") without needing to tap refresh every time.
  // Deliberately doesn't scroll — a periodic jump would be disruptive
  // exactly when this is most useful, mid-freestyle.
  let autoRefreshTimer = null;

  function clampAutoRefreshSeconds(v) {
    if (!Number.isFinite(v)) return 60;
    return Math.min(3600, Math.max(5, Math.round(v)));
  }

  function updateAutoRefresh() {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }
    if (autoRefreshToggle.checked) {
      autoRefreshTimer = setInterval(() => generate(), autoRefreshSeconds * 1000);
    }
  }

  autoRefreshToggle.addEventListener("change", () => {
    updateAutoRefresh();
    saveSettings();
  });

  autoRefreshSecondsInput.addEventListener("change", () => {
    autoRefreshSeconds = clampAutoRefreshSeconds(parseInt(autoRefreshSecondsInput.value, 10));
    autoRefreshSecondsInput.value = autoRefreshSeconds;
    updateAutoRefresh(); // restart on the new interval so a change takes effect immediately
    saveSettings();
  });

  function updatePlaylistVisibility() {
    playlistPanel.hidden = !playlistToggle.checked;
  }
  function updatePlaylistSource() {
    const source = playlistSourceSelect.value;
    spotifyEmbed.hidden = source !== "spotify";
    youtubeEmbed.hidden = source !== "youtube";
    localPlayer.hidden = source !== "local";
    metronomePlayer.hidden = source !== "metronome";
    if (source === "local") {
      loadLocalBeat(localBeatIndex, { autoplay: false }); // never auto-play on a bare source switch — browsers block it without a gesture anyway, and it'd be a surprise if they didn't
    } else if (localIsPlaying || localWantsPlaying) {
      setLocalPlaying(false);
    }
    if (source !== "metronome" && metronomeRunning) stopMetronome();
  }
  playlistToggle.addEventListener("change", () => {
    updatePlaylistVisibility();
    saveSettings();
  });
  playlistSourceSelect.addEventListener("change", () => {
    updatePlaylistSource();
    saveSettings();
  });

  // ---- local beats player ----
  // Each bundled beat (data/beats-data.js) was trimmed to a bar-aligned loop
  // point. That alone isn't enough for gapless repeats though: native
  // <audio loop> re-runs the container/codec decode pipeline from byte 0 on
  // every repeat, and MP3's block-based decoding reintroduces a tiny bit of
  // encoder priming/padding at that boundary every single time — an
  // audible click or gap on every repeat no matter how cleanly the file
  // itself is trimmed. So instead we decode each beat once, up front, into
  // a single continuous Web Audio AudioBuffer and loop *that* — an
  // AudioBufferSourceNode's loop point is just an index into already-decoded
  // PCM, so it never re-touches the codec boundary and is sample-accurate.
  let localAudioCtx = null;
  let localGainNode = null;
  let localSourceNode = null;
  let localBuffer = null;
  let localCurrentFile = null;
  let localIsPlaying = false;
  let localWantsPlaying = false; // user intent; applied once the buffer is ready if decode is still in flight
  let localPlayOffset = 0; // seconds into the buffer where playback last started/paused
  let localPlayStartedAt = 0; // localAudioCtx.currentTime when the current source node started
  let localLoadToken = 0;
  let localProgressRAF = null;
  const localBufferCache = new Map(); // beat.file -> Promise<AudioBuffer>, decoded at most once per file

  function getLocalAudioCtx() {
    if (!localAudioCtx) {
      localAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      localGainNode = localAudioCtx.createGain();
      localGainNode.gain.value = localVolume;
      localGainNode.connect(localAudioCtx.destination);
    }
    return localAudioCtx;
  }
  function decodeLocalBeat(file) {
    if (localBufferCache.has(file)) return localBufferCache.get(file);
    const ctx = getLocalAudioCtx();
    const promise = fetch(file)
      .then((r) => r.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data));
    localBufferCache.set(file, promise);
    return promise;
  }
  function stopLocalPlaybackNode() {
    if (localSourceNode) {
      localSourceNode.onended = null; // this is a deliberate stop, not the track reaching its natural end
      try { localSourceNode.stop(); } catch (e) {}
      localSourceNode.disconnect();
      localSourceNode = null;
    }
  }
  function currentLocalOffset() {
    if (!localBuffer) return 0;
    if (!localIsPlaying) return localPlayOffset;
    const elapsed = localPlayOffset + (localAudioCtx.currentTime - localPlayStartedAt);
    return localLoop ? elapsed % localBuffer.duration : Math.min(elapsed, localBuffer.duration);
  }
  function startLocalPlayback(offset) {
    stopLocalPlaybackNode();
    const ctx = getLocalAudioCtx();
    ctx.resume().catch(() => {}); // blocked (e.g. no user gesture yet) — the play/pause UI stays honest via localWantsPlaying either way
    const node = ctx.createBufferSource();
    node.buffer = localBuffer;
    node.loop = localLoop;
    node.connect(localGainNode);
    const dur = localBuffer.duration;
    const off = dur > 0 ? ((offset % dur) + dur) % dur : 0;
    node.start(0, off);
    node.onended = () => {
      if (localSourceNode !== node) return; // superseded by a later stop/seek/switch
      localSourceNode = null;
      localIsPlaying = false;
      localWantsPlaying = false;
      localPlayOffset = 0;
      stopLocalProgressLoop();
      updateLocalPlayerPlayUI();
    };
    localSourceNode = node;
    localPlayStartedAt = ctx.currentTime;
    localPlayOffset = off;
    localIsPlaying = true;
  }
  function startLocalProgressLoop() {
    if (localProgressRAF) return;
    const tick = () => {
      updateLocalPlayerProgressUI();
      localProgressRAF = requestAnimationFrame(tick);
    };
    localProgressRAF = requestAnimationFrame(tick);
  }
  function stopLocalProgressLoop() {
    if (localProgressRAF) {
      cancelAnimationFrame(localProgressRAF);
      localProgressRAF = null;
    }
  }
  function setLocalPlaying(shouldPlay) {
    localWantsPlaying = shouldPlay;
    if (!localBuffer) { updateLocalPlayerPlayUI(); return; } // still decoding — applied once the promise resolves
    if (shouldPlay) {
      if (!localIsPlaying) {
        startLocalPlayback(localPlayOffset);
        startLocalProgressLoop();
      }
    } else if (localIsPlaying) {
      localPlayOffset = currentLocalOffset();
      stopLocalPlaybackNode();
      localIsPlaying = false;
      stopLocalProgressLoop();
    }
    updateLocalPlayerPlayUI();
  }
  function seekLocalPlayback(t) {
    if (!localBuffer) return;
    const target = clamp(t, 0, localBuffer.duration);
    localPlayOffset = target;
    if (localIsPlaying) startLocalPlayback(target);
  }
  function updateLocalPlayerPlayUI() {
    const showPause = localIsPlaying || (localWantsPlaying && !localBuffer);
    localPlayerPlayBtn.textContent = showPause ? "Pause" : "Play";
    // Keeps OS-level media controls (lock screen, hardware/headset keys,
    // Chrome's media notification) honest about play/pause state — without
    // this they default to "none" and the play/pause key does nothing,
    // since this player is raw Web Audio, not an <audio> element the
    // browser can infer state from automatically.
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = showPause ? "playing" : "paused";
    }
  }
  function updateLocalPlayerLoopUI() {
    localPlayerLoopBtn.classList.toggle("active", localLoop);
    if (localSourceNode) localSourceNode.loop = localLoop; // live-update the node already playing
  }
  function updateLocalPlayerVolumeUI() {
    const pct = Math.round(localVolume * 100);
    localPlayerVolumeSlider.value = String(pct);
    localPlayerVolumeValue.textContent = `${pct}%`;
    if (localGainNode) localGainNode.gain.value = localVolume;
  }
  // While the user is dragging the seek handle, the progress loop must not
  // fight the drag by snapping the handle back to the still-playing
  // position — isScrubbingLocalPlayer suppresses just the handle/current-time
  // half of the sync until they let go.
  let isScrubbingLocalPlayer = false;
  function updateLocalPlayerProgressUI() {
    const duration = localBuffer ? localBuffer.duration : 0;
    const hasDuration = isFinite(duration) && duration > 0;
    localPlayerSeek.max = String(hasDuration ? Math.floor(duration) : 0);
    localPlayerDuration.textContent = hasDuration ? formatMinSec(Math.floor(duration)) : "0:00";
    if (isScrubbingLocalPlayer) return;
    const current = Math.floor(currentLocalOffset());
    localPlayerSeek.value = String(current);
    localPlayerCurrentTime.textContent = formatMinSec(current);
    // Lets OS media controls show/scrub a progress bar for this track, same
    // motivation as the playbackState line in updateLocalPlayerPlayUI.
    if ("mediaSession" in navigator && hasDuration) {
      try {
        navigator.mediaSession.setPositionState({ duration, playbackRate: 1, position: Math.min(current, duration) });
      } catch (e) {}
    }
  }
  function loadLocalBeat(index, opts) {
    const wantsPlaying = opts && typeof opts.autoplay === "boolean" ? opts.autoplay : localWantsPlaying;
    localBeatIndex = ((index % LOCAL_BEATS.length) + LOCAL_BEATS.length) % LOCAL_BEATS.length;
    const beat = LOCAL_BEATS[localBeatIndex];
    localPlayerTrack.textContent = `${beat.title} — ${beat.genre}`;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: beat.title,
        artist: beat.genre,
        album: "RhymeJoy — Local Beats",
      });
    }

    if (localCurrentFile === beat.file) {
      setLocalPlaying(wantsPlaying);
      return;
    }

    stopLocalPlaybackNode();
    localIsPlaying = false;
    localPlayOffset = 0;
    localBuffer = null;
    localCurrentFile = beat.file;
    localWantsPlaying = wantsPlaying;
    updateLocalPlayerProgressUI(); // reset to 0:00/0:00 until the new file's metadata loads
    updateLocalPlayerPlayUI();

    const token = ++localLoadToken;
    decodeLocalBeat(beat.file).then((buffer) => {
      if (token !== localLoadToken) return; // superseded by a newer load
      localBuffer = buffer;
      updateLocalPlayerProgressUI();
      setLocalPlaying(localWantsPlaying);
    }).catch(() => {
      if (token !== localLoadToken) return;
      localWantsPlaying = false;
      updateLocalPlayerPlayUI();
    });
  }
  // Named (rather than inlined into the click listeners) so the Media
  // Session action handlers below can drive the exact same code paths as
  // the on-screen buttons — hardware/headset keys and lock-screen controls
  // should behave identically to clicking Prev/Next/Play.
  function localPlayerGoPrev() {
    loadLocalBeat(localBeatIndex - 1);
    saveSettings();
  }
  function localPlayerGoNext() {
    loadLocalBeat(localBeatIndex + 1);
    saveSettings();
  }
  function localPlayerStartOrResume() {
    if (!localCurrentFile) { loadLocalBeat(localBeatIndex, { autoplay: true }); return; }
    setLocalPlaying(true);
  }
  localPlayerPrevBtn.addEventListener("click", localPlayerGoPrev);
  localPlayerNextBtn.addEventListener("click", localPlayerGoNext);
  localPlayerPlayBtn.addEventListener("click", () => {
    const showingPause = localIsPlaying || (localWantsPlaying && !localBuffer);
    if (showingPause) {
      setLocalPlaying(false);
    } else {
      localPlayerStartOrResume();
    }
  });
  localPlayerSeek.addEventListener("pointerdown", () => { isScrubbingLocalPlayer = true; });
  localPlayerSeek.addEventListener("input", () => {
    const t = Number(localPlayerSeek.value);
    localPlayerCurrentTime.textContent = formatMinSec(t);
    seekLocalPlayback(t);
  });
  localPlayerSeek.addEventListener("pointerup", () => { isScrubbingLocalPlayer = false; });
  localPlayerSeek.addEventListener("change", () => { isScrubbingLocalPlayer = false; });
  localPlayerLoopBtn.addEventListener("click", () => {
    localLoop = !localLoop;
    updateLocalPlayerLoopUI();
    saveSettings();
  });
  localPlayerVolumeSlider.addEventListener("input", () => {
    localVolume = clamp(parseInt(localPlayerVolumeSlider.value, 10), 0, 100) / 100;
    updateLocalPlayerVolumeUI();
  });
  localPlayerVolumeSlider.addEventListener("change", saveSettings);

  // OS-level media controls (lock screen, hardware/headset play-pause-
  // prev-next keys, Chrome's media notification) only route to a page that
  // registers Media Session action handlers — without this, those buttons
  // do nothing at all here since the local player is raw Web Audio, not an
  // <audio> element the browser would otherwise infer transport controls
  // from. Spotify/YouTube already get this for free from their own iframe's
  // native player, which is why only the local player needs it wired up.
  // Safari throws on setActionHandler for actions it doesn't support (e.g.
  // "seekto"), so each registration is wrapped individually.
  if ("mediaSession" in navigator) {
    const setMediaHandler = (action, handler) => {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
    };
    setMediaHandler("play", localPlayerStartOrResume);
    setMediaHandler("pause", () => setLocalPlaying(false));
    setMediaHandler("stop", () => setLocalPlaying(false));
    setMediaHandler("previoustrack", localPlayerGoPrev);
    setMediaHandler("nexttrack", localPlayerGoNext);
    setMediaHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") seekLocalPlayback(details.seekTime);
    });
  }

  // Test-only seam: the Web Audio state (decoded buffer, live source node,
  // playback offset) has no DOM surface for test/smoke.html to read the way
  // it could read an <audio> element's properties, so expose just enough of
  // it read-only for the local-beats tests to verify real behavior.
  window.__localBeatsDebug = {
    get loop() { return localLoop; },
    get duration() { return localBuffer ? localBuffer.duration : 0; },
    get isPlaying() { return localIsPlaying; },
    get offset() { return currentLocalOffset(); },
    refreshProgressUI: () => updateLocalPlayerProgressUI(),
  };

  // Spotify's embed is cross-origin, so we can't reach into it — but when
  // its internal UI shifts focus to highlight a newly-playing track,
  // scrollIntoView() on a focused element inside a nested browsing context
  // is spec'd to propagate up through the frame's ancestors, which yanks
  // our whole page's scroll position to the player. We can't stop that
  // happening inside the iframe, so instead we snapshot our own scroll
  // position continuously and snap back to it if focus moves into the
  // Spotify iframe — a deliberate click into the player leaves the user
  // already scrolled there, so this only ever cancels the unwanted jump.
  let lastKnownScrollY = window.scrollY;
  window.addEventListener("scroll", () => {
    if (document.activeElement !== spotifyEmbed) lastKnownScrollY = window.scrollY;
  }, { passive: true });
  window.addEventListener("blur", () => {
    requestAnimationFrame(() => {
      if (document.activeElement === spotifyEmbed) {
        window.scrollTo({ top: lastKnownScrollY, behavior: "instant" });
      }
    });
  });

  guidelinesDetails.addEventListener("toggle", saveSettings);
  optionsDetails.addEventListener("toggle", saveSettings);
  advancedDetails.addEventListener("toggle", saveSettings);

  // Quiz/reveal mode: masks word B (the "answer") in every pair card at one
  // of a few hint strengths so you can try to come up with the rhyme
  // yourself first, then switch back to "Pairs" to check. Not persisted —
  // like Hide UI, you want a fresh reveal state on a new visit.
  //   words    — hide the whole slot (and the tie arrow) via CSS
  //   syllable — reveal word B's first syllable, mask the rest
  //   letter   — reveal just its first letter
  //   family   — reveal its rhyme tail (the vowel+coda it shares with word
  //              A — see maskedDisplay above), mask the leading consonants
  let revealMode = "pairs";
  function updateRevealModeUI() {
    revealModePills.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.revealMode === revealMode);
    });
    pairsContainer.classList.toggle("single-words", revealMode === "words");
  }
  revealModePills.forEach((btn) => {
    btn.addEventListener("click", () => {
      revealMode = btn.dataset.revealMode;
      updateRevealModeUI();
      renderPairs(currentPairs, selectedCount); // re-mask what's already on screen, no new pairs
    });
  });

  // Performance mode: hide every settings panel (and the top action row
  // that lives inside .settings-col) so only the pair cards, the bottom
  // refresh button, and the music player remain — not persisted, since you
  // always want your settings panel back on a fresh visit.
  let uiHidden = false;
  function updateHideUiUI() {
    settingsCol.hidden = uiHidden;
    hideUiBtn.textContent = uiHidden ? "Show UI" : "Hide UI";
  }
  hideUiBtn.addEventListener("click", () => {
    uiHidden = !uiHidden;
    updateHideUiUI();
  });

  // ---- keyboard shortcuts ----
  // Opt-in via #shortcutsToggle so they never surprise someone who hasn't
  // turned them on. Always ignored while typing into a form field. Space/
  // Enter are further ignored when a button/link/summary has focus, since
  // those already activate on Space/Enter natively — without that check a
  // focused pill would both toggle itself AND trigger a refresh.
  shortcutsToggle.addEventListener("change", saveSettings);

  const SHORTCUT_TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
  const SHORTCUT_NATIVE_ACTIVATION_TAGS = new Set(["BUTTON", "A", "SUMMARY"]);
  function isShortcutTypingTarget(target) {
    return SHORTCUT_TEXT_ENTRY_TAGS.has(target.tagName) || target.isContentEditable;
  }

  // 'S' cheat-sheet overlay — deliberately not persisted, same reasoning as
  // notepadVisible: a fresh visit shouldn't resume showing it.
  let shortcutsPanelVisible = false;
  function updateShortcutsPanelUI() {
    shortcutsPanel.hidden = !shortcutsPanelVisible;
  }
  function toggleShortcutsPanel() {
    shortcutsPanelVisible = !shortcutsPanelVisible;
    updateShortcutsPanelUI();
  }
  shortcutsCloseBtn.addEventListener("click", toggleShortcutsPanel);

  // "Hold D" reveals every definition for as long as it's held, then hides
  // them again on release — but only the ones this hold actually opened, so
  // a definition the user already had open (via a manual click, in Simple
  // Definition mode) doesn't get closed out from under them when they let
  // go. It works no matter which Definitions display style is active: the
  // lookup is WORDNET_DEFS, not whatever the current style renders, so it's
  // a cheat-peek shortcut independent of the "Definitions" setting.
  let heldDefEls = null;
  function revealAllDefsForHold() {
    if (heldDefEls) return;
    heldDefEls = [];
    pairsContainer.querySelectorAll(".word-slot .word").forEach((wordEl) => {
      const defEl = wordEl.closest(".word-slot").querySelector(".word-def");
      if (defEl.hidden) {
        heldDefEls.push(defEl);
        revealSimpleDefinition(wordEl);
      }
    });
  }
  function releaseHeldDefs() {
    if (!heldDefEls) return;
    heldDefEls.forEach((defEl) => { defEl.hidden = true; });
    heldDefEls = null;
  }

  document.addEventListener("keydown", (e) => {
    if (!shortcutsToggle.checked) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (isShortcutTypingTarget(e.target)) return;
    if (e.key === "c" || e.key === "C") {
      collabToggle.click();
    } else if (e.key === " " || e.key === "Enter") {
      if (SHORTCUT_NATIVE_ACTIVATION_TAGS.has(e.target.tagName)) return;
      e.preventDefault();
      generate(true);
    } else if (e.key === "d" || e.key === "D") {
      e.preventDefault();
      revealAllDefsForHold();
    } else if (e.key === "n" || e.key === "N") {
      showNotepadBtn.click();
    } else if (e.key === "s" || e.key === "S") {
      toggleShortcutsPanel();
    } else if (e.key === "m" || e.key === "M") {
      const opts = playlistSourceSelect.options;
      playlistSourceSelect.selectedIndex = (playlistSourceSelect.selectedIndex + 1) % opts.length;
      playlistSourceSelect.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (e.key === "l" || e.key === "L") {
      e.preventDefault();
      const langs = [...langPills];
      const idx = langs.findIndex((btn) => btn.dataset.lang === currentLanguage);
      langs[(idx + 1) % langs.length].click();
    }
  });
  document.addEventListener("keyup", (e) => {
    if (e.key === "d" || e.key === "D") releaseHeldDefs();
  });
  // Releases a still-held D if focus leaves the window mid-hold (e.g.
  // alt-tabbing away) — otherwise no keyup ever arrives to clear it.
  window.addEventListener("blur", releaseHeldDefs);

  // ---- init ----
  guidelinesDetails.open = guidelinesOpen;
  optionsDetails.open = optionsOpen;
  advancedDetails.open = advancedOpen;
  setDefStyleUI();
  updateRevealModeUI();
  updateDeletedStatus();
  updateShowTimerBtnUI();
  updateTimerModeUI();
  timerLoopBtn.classList.toggle("active", timerLoop);
  updateTimerSizeUI();
  updateTimerDurationUnitUI();
  updateTimerSoundUI();
  updateTimerVolumeUI();
  updateMetronomeBpmUI();
  updateMetronomeVolumeUI();
  updateMetronomeEmphasisUI();
  updateShortcutsPanelUI();
  notepadTextarea.value = loadNotepadText();
  updateShowNotepadUI();
  playlistToggle.checked = playlistVisible;
  playlistSourceSelect.value = playlistSource;
  updateLocalPlayerLoopUI();
  updateLocalPlayerVolumeUI();
  updatePlaylistSource();
  collabToggle.checked = collabEnabled;
  updateCollabOptionsUI();
  shortcutsToggle.checked = shortcutsEnabled;
  if (customCountActive) customCountInput.value = selectedCount;
  autoRefreshToggle.checked = autoRefreshEnabled;
  autoRefreshSecondsInput.value = autoRefreshSeconds;
  setLangPillsUI();
  setCountPillsUI();
  slantToggle.checked = activeTypes.has("slant");
  setTypePillsUI();
  updateSlantRatioUI();
  updateSlantMinScoreUI();
  renderDiffUI();
  renderSyllableUI();
  updateSensitiveModeUI();
  updateCategoryUI();
  updatePosUI();
  applyTheme();
  updatePlaylistVisibility();
  updateHideUiUI();
  updateAutoRefresh();
  generate();
})();

