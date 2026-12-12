"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Building2,
  CalendarDays,
  FileSearch,
  GitCompare,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useLocaleSwitcher, type SupportedLocale } from "@/components/locale-provider";
import { cn, formatINR } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", labelKey: "dashboard", icon: LayoutDashboard },
  { href: "/listings", labelKey: "listings", icon: Building2 },
  { href: "/analysis", labelKey: "analysis", icon: ShieldAlert },
  { href: "/compare", labelKey: "compare", icon: GitCompare },
  { href: "/financials", labelKey: "financials", icon: IndianRupee },
  { href: "/agreements", labelKey: "agreements", icon: FileSearch },
  { href: "/commute", labelKey: "commute", icon: MapPin },
  { href: "/visits", labelKey: "visits", icon: CalendarDays },
  { href: "/chat", labelKey: "chat", icon: MessageSquareText },
  { href: "/console", labelKey: "console", icon: Users },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, token, ready, logout } = useAuth();
  const { locale, setLocale } = useLocaleSwitcher();
  const tNav = useTranslations("Nav");
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeOrg = user?.memberships?.[0];
  const brandName = activeOrg?.display_name || "FlatHunt AI";
  const brandColor = activeOrg?.primary_color || "#4f46e5";

  if (pathname === "/login") {
    return <>{children}</>;
  }

  if (!ready || !token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Verifying your FlatHunt AI session...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Mobile Header */}
      <header className="lg:hidden flex items-center justify-between px-4 py-3 bg-white border-b border-slate-200 sticky top-0 z-30">
        <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
          <div
            className="h-8 w-8 rounded-lg text-white flex items-center justify-center"
            style={{ backgroundColor: brandColor }}
          >
            <Sparkles className="h-4 w-4" />
          </div>
          <span>{brandName}</span>
        </Link>
        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          className="p-2 rounded-lg border border-slate-200 text-slate-700"
          aria-label="Toggle Menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="p-5 border-b border-slate-200 hidden lg:flex items-center gap-2.5">
          <div
            className="h-9 w-9 rounded-xl text-white flex items-center justify-center shadow-xs"
            style={{ backgroundColor: brandColor }}
          >
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="font-semibold text-slate-900 leading-none">{brandName}</div>
            <div className="text-[11px] text-slate-500 mt-1">Tenant Relocation Platform</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                  active
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-indigo-600" : "text-slate-400")} />
                <span>{tNav(item.labelKey)}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 bg-slate-50/70 space-y-2.5">
          <div>
            <div className="text-xs font-semibold text-slate-900 truncate">{user?.name || "Tenant"}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {user?.origin_city} → {user?.destination_city}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] text-slate-700">
                {formatINR(user?.preferences?.monthly_budget ?? 30000)}
              </span>
              <span className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] text-slate-700">
                {user?.preferences?.preferred_bhk ?? "2BHK"}
              </span>
              <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] text-indigo-700">
                {user?.move_in_days ?? 18}d Left
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <label htmlFor="ui-locale-select" className="text-[11px] text-slate-500">
              UI Language
            </label>
            <select
              id="ui-locale-select"
              value={locale}
              onChange={(e) => setLocale(e.target.value as SupportedLocale)}
              className="h-7 rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-700"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="kn">ಕನ್ನಡ</option>
            </select>
          </div>

          <button
            type="button"
            onClick={logout}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            {tNav("signOut")}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 flex items-center justify-around px-1 py-1.5"
      >
        {[
          { href: "/", label: tNav("dashboard"), icon: LayoutDashboard },
          { href: "/listings", label: tNav("listings"), icon: Building2 },
          { href: "/visits", label: tNav("visits"), icon: CalendarDays },
          { href: "/chat", label: tNav("chat"), icon: MessageSquareText },
          { href: "/console", label: tNav("console"), icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              className={cn(
                "flex flex-col items-center gap-0.5 px-2 py-1 rounded text-[10px] font-medium",
                active ? "text-indigo-700" : "text-slate-500"
              )}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-[60px]">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
