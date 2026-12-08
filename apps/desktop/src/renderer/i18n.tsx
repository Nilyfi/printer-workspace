import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Language } from "../shared/language";
import { englishMessages } from "./messages.en";

type Values = Readonly<Record<string, string | number>>;
export type Translate = (message: string, values?: Values) => string;

export function translate(
  language: Language,
  message: string,
  values?: Values,
) {
  const localized =
    language === "en" && Object.hasOwn(englishMessages, message)
      ? englishMessages[message]
      : message;
  return values === undefined
    ? localized
    : localized.replace(/\{(\w+)\}/g, (placeholder, key: string) =>
        Object.hasOwn(values, key) ? String(values[key]) : placeholder,
      );
}

const russianPlurals = new Intl.PluralRules("ru");

export function quantityLabel(
  language: Language,
  count: number,
  forms: readonly [one: string, few: string, many: string],
) {
  const category =
    language === "ru"
      ? russianPlurals.select(count)
      : count === 1
        ? "one"
        : "other";
  const word =
    category === "one" ? forms[0] : category === "few" ? forms[1] : forms[2];
  return count + " " + translate(language, word);
}

type InterfaceLanguage = {
  language: Language;
  t: Translate;
  setLanguage: (language: Language) => Promise<void>;
  languageError: string;
  savingLanguage: boolean;
};

const LanguageContext = createContext<InterfaceLanguage>({
  language: "ru",
  t: (message, values) => translate("ru", message, values),
  setLanguage: async () => {},
  languageError: "",
  savingLanguage: false,
});

export function useI18n() {
  return useContext(LanguageContext);
}

const languageKey = "printer-language";

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState<Language>(() =>
    localStorage.getItem(languageKey) === "en" ? "en" : "ru",
  );
  const [failed, setFailed] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const changing = useRef(false);
  const selected = useRef(false);
  const bridge = window.printerPreferences;
  const t = useCallback<Translate>(
    (message, values) => translate(language, message, values),
    [language],
  );

  useEffect(() => {
    let active = true;
    void bridge
      ?.getLanguage()
      .then((restored) => {
        if (active && !selected.current) updateLanguage(restored);
      })
      .catch(() => {
        // The cached language still allows the interface to render.
      });
    return () => {
      active = false;
    };
  }, [bridge]);

  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem(languageKey, language);
  }, [language]);

  const setLanguage = useCallback(
    async (next: Language) => {
      if (changing.current || next === language) return;
      changing.current = true;
      selected.current = true;
      setSavingLanguage(true);
      setFailed(false);
      try {
        await bridge?.setLanguage(next);
        updateLanguage(next);
      } catch {
        setFailed(true);
      } finally {
        changing.current = false;
        setSavingLanguage(false);
      }
    },
    [bridge, language],
  );

  const value = useMemo<InterfaceLanguage>(
    () => ({
      language,
      t,
      setLanguage,
      languageError: failed ? t("Не удалось сохранить язык интерфейса.") : "",
      savingLanguage,
    }),
    [failed, language, savingLanguage, setLanguage, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}
