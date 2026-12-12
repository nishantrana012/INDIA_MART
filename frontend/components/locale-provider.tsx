"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import hiMessages from "@/messages/hi.json";
import knMessages from "@/messages/kn.json";

export type SupportedLocale = "en" | "hi" | "kn";

const MESSAGE_BUNDLES: Record<SupportedLocale, typeof enMessages> = {
  en: enMessages,
  hi: hiMessages,
  kn: knMessages,
};

const LocaleContext = createContext<{
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
}>({
  locale: "en",
  setLocale: () => {},
});

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>("en");

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const saved = typeof window !== "undefined" ? window.localStorage.getItem("flathunt_locale") : null;
      if (saved === "en" || saved === "hi" || saved === "kn") {
        setLocaleState(saved);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = (next: SupportedLocale) => {
    setLocaleState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("flathunt_locale", next);
    }
  };

  return (
    <LocaleContext.Provider value={{ locale, setLocale }}>
      <NextIntlClientProvider locale={locale} messages={MESSAGE_BUNDLES[locale]} timeZone="Asia/Kolkata">
        {children}
      </NextIntlClientProvider>
    </LocaleContext.Provider>
  );
}

export function useLocaleSwitcher() {
  return useContext(LocaleContext);
}
