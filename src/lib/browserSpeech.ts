import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function stripMarkdownForSpeech(raw: string): string {
  return (raw || '')
    // Remove fenced code blocks completely
    .replace(/```[\s\S]*?```/g, ' code snippet ')
    // Inline code -> keep inner text without backticks
    .replace(/`([^`]+)`/g, '$1')
    // Links [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Raw URLs
    .replace(/https?:\/\/\S+/g, '')
    // Heading hashes, blockquote arrows, list bullets
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[\s]*[-*•]\s+/gm, '')
    // Bold / italic / strikethrough markers
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    // Residual stray markdown chars
    .replace(/[#*`]/g, '')
    // Collapse whitespace/newlines into natural pauses
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function useSpeechRecognition(options: {
  onFinalText: (chunk: string) => void;
}) {
  const { onFinalText } = options;
  const onFinalRef = useRef(onFinalText);
  onFinalRef.current = onFinalText;

  const [isSupported, setIsSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setIsSupported(isSpeechRecognitionSupported());
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
      recRef.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setIsListening(false);
    setInterimText('');
  }, []);

  const start = useCallback(() => {
    setError(null);
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser. Try Chrome, Edge, or Safari.');
      return;
    }

    // Stop any previous session cleanly
    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {
        // ignore
      }
    }

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';

      rec.onstart = () => {
        setIsListening(true);
        setInterimText('');
        setError(null);
      };

      rec.onresult = (event) => {
        let finalChunk = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = res[0]?.transcript || '';
          if (res.isFinal) {
            finalChunk += transcript;
          } else {
            interim += transcript;
          }
        }
        if (finalChunk.trim()) {
          onFinalRef.current(finalChunk.trim());
        }
        setInterimText(interim.trim());
      };

      rec.onerror = (event) => {
        const code = event.error;
        if (code === 'aborted') return;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('Microphone permission denied. Allow mic access in browser settings to dictate.');
        } else if (code === 'audio-capture') {
          setError('No microphone detected on this device.');
        } else if (code === 'no-speech') {
          setError('No speech heard. Tap the mic and try speaking again.');
        } else if (code === 'network') {
          setError('Speech recognition network error. Check your connection and retry.');
        } else {
          setError('Voice input stopped unexpectedly. Please try again.');
        }
        setIsListening(false);
        setInterimText('');
      };

      rec.onend = () => {
        setIsListening(false);
        setInterimText('');
        recRef.current = null;
      };

      recRef.current = rec;
      rec.start();
    } catch {
      setIsListening(false);
      setError('Could not start microphone dictation in this browser.');
    }
  }, []);

  const toggle = useCallback(() => {
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  const clearError = useCallback(() => setError(null), []);

  return {
    isSupported,
    isListening,
    interimText,
    error,
    start,
    stop,
    toggle,
    clearError,
  };
}

export interface SpeechSynthesisController {
  isSupported: boolean;
  activeId: string | null;
  isSpeaking: boolean;
  isPaused: boolean;
  error: string | null;
  errorId: string | null;
  speak: (id: string, rawText: string) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  clearError: () => void;
}

export function useSpeechSynthesis(): SpeechSynthesisController {
  const [isSupported, setIsSupported] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorId, setErrorId] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    setIsSupported(isSpeechSynthesisSupported());
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const stop = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    utteranceRef.current = null;
    setActiveId(null);
    setIsSpeaking(false);
    setIsPaused(false);
  }, []);

  const pause = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.pause();
        setIsPaused(true);
      } catch {
        // ignore
      }
    }
  }, []);

  const resume = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.resume();
        setIsPaused(false);
      } catch {
        // ignore
      }
    }
  }, []);

  const speak = useCallback((id: string, rawText: string) => {
    setError(null);
    setErrorId(null);

    if (!isSpeechSynthesisSupported()) {
      setError('Read-aloud speech synthesis is not supported in this browser.');
      setErrorId(id);
      return;
    }

    const clean = stripMarkdownForSpeech(rawText);
    if (!clean) {
      setError('No readable text found for this message.');
      setErrorId(id);
      return;
    }

    try {
      const synth = window.speechSynthesis;
      synth.cancel();

      const voices = synth.getVoices();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = 1.02;
      utterance.pitch = 1.0;

      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith('en') && v.localService) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
        voices[0];
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      utterance.onstart = () => {
        setActiveId(id);
        setIsSpeaking(true);
        setIsPaused(false);
      };

      utterance.onpause = () => {
        setIsPaused(true);
      };

      utterance.onresume = () => {
        setIsPaused(false);
      };

      utterance.onend = () => {
        setActiveId((curr) => (curr === id ? null : curr));
        setIsSpeaking(false);
        setIsPaused(false);
        if (utteranceRef.current === utterance) utteranceRef.current = null;
      };

      utterance.onerror = (ev) => {
        const code = ev.error;
        if (code === 'canceled' || code === 'interrupted') {
          return;
        }
        setActiveId((curr) => (curr === id ? null : curr));
        setIsSpeaking(false);
        setIsPaused(false);
        setError(
          code === 'not-allowed'
            ? 'Browser blocked auto-play audio. Tap Read Aloud to play.'
            : 'No browser voice available or speech playback failed.'
        );
        setErrorId(id);
        if (utteranceRef.current === utterance) utteranceRef.current = null;
      };

      utteranceRef.current = utterance;
      setActiveId(id);
      setIsSpeaking(true);
      setIsPaused(false);
      synth.speak(utterance);
    } catch {
      setActiveId(null);
      setIsSpeaking(false);
      setIsPaused(false);
      setError('Could not start browser read-aloud.');
      setErrorId(id);
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setErrorId(null);
  }, []);

  return {
    isSupported,
    activeId,
    isSpeaking,
    isPaused,
    error,
    errorId,
    speak,
    pause,
    resume,
    stop,
    clearError,
  };
}
