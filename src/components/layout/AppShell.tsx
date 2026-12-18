import { useCallback, useEffect, useMemo, useState } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Menu, LogOut, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { navGroups } from "@/lib/navigation";
import { APP_ENVIRONMENT, APP_VERSION } from "@/lib/appInfo";
import { useAuth } from "@/features/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { SystemHealthPopover } from "@/components/layout/SystemHealthPopover";
import { UpdatedAt } from "@/components/shared/UpdatedAt";

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("flex min-w-0 items-center", compact ? "justify-center" : "gap-2.5")}>
      <div className="flex h-8 shrink-0 items-center justify-center rounded-md bg-board px-2 text-[13px] font-bold text-success">
        PTM
      </div>
      {!compact && <div className="truncate text-[15px] font-semibold text-foreground">Porter Music Admin</div>}
    </div>
  );
}

function SidebarNav({ compact = false, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2" aria-label="Navegação principal">
      {navGroups.map((group) => (
        <div key={group.label}>
          {!compact && <div className="px-3 pb-1 text-xs text-muted-foreground">{group.label}</div>}
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                onClick={onNavigate}
                title={compact ? item.label : undefined}
                aria-label={compact ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    "flex h-9 items-center rounded-md text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    compact ? "justify-center" : "gap-3 px-3",
                    isActive
                      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground [&_svg]:text-success"
                      : "text-sidebar-foreground hover:bg-foreground/[0.06] [&_svg]:text-muted-foreground",
                  )
                }
              >
                <item.icon className="size-4 shrink-0" />
                {!compact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                {!compact && !item.ready && <span className="shrink-0 text-xs opacity-70">Em breve</span>}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

const ROLE_LABEL: Record<string, string> = {
  superadmin: "Superadministrador",
  unit_manager: "Gestor de condomínio",
  operations_manager: "Gestor de operação",
  content_manager: "Gestor de conteúdo",
  challenge_manager: "Gestor de desafios",
  release_manager: "Gestor de versões",
  auditor: "Auditor",
  support_readonly: "Suporte (somente leitura)",
};

function SidebarFooter({ compact = false }: { compact?: boolean }) {
  const { session, adminUser, signOut } = useAuth();

  return (
    <div className="shrink-0 px-3 pb-3 pt-2">
      <div className={cn("flex items-center", compact ? "justify-center" : "gap-2 pl-3")}>
        {!compact && (
          <div className="min-w-0 flex-1" title={session?.user.email ?? undefined}>
            <p className="truncate text-sm font-medium text-foreground">{adminUser?.display_name || session?.user.email || "Administrador"}</p>
            <p className="truncate text-xs text-muted-foreground">{adminUser ? ROLE_LABEL[adminUser.role] ?? "Administrador" : "Administrador"}</p>
          </div>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void signOut()}
          title="Sair"
          aria-label="Sair"
          className="shrink-0 text-muted-foreground"
        >
          <LogOut className="h-4 w-4" />
        </Button>
      </div>
      {!compact && <p className="mt-2 pl-3 text-xs tabular-nums text-muted-foreground">Versão {APP_VERSION} ({APP_ENVIRONMENT})</p>}
    </div>
  );
}

export function AppShell() {
  const queryClient = useQueryClient();
  const activeFetches = useIsFetching();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("ptm-admin-sidebar") === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [compact, setCompact] = useState(() => localStorage.getItem("ptm-admin-density") === "compact");
  const location = useLocation();
  const pageUpdatedAt = useMemo(() => {
    const timestamps = queryClient.getQueryCache().getAll()
      .filter((query) => query.getObserversCount() > 0 && query.state.dataUpdatedAt > 0)
      .map((query) => query.state.dataUpdatedAt);
    return timestamps.length ? Math.max(...timestamps) : null;
  }, [activeFetches, location.pathname, queryClient]);

  useEffect(() => {
    localStorage.setItem("ptm-admin-density", compact ? "compact" : "comfortable");
  }, [compact]);

  useEffect(() => {
    localStorage.setItem("ptm-admin-sidebar", collapsed ? "collapsed" : "expanded");
  }, [collapsed]);

  const toggleCompact = useCallback(() => setCompact((value) => !value), []);
  const refreshActiveData = useCallback(() => {
    void queryClient.invalidateQueries({ type: "active" });
  }, [queryClient]);

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground" data-density={compact ? "compact" : "comfortable"}>
      <aside className={cn("hidden h-screen shrink-0 flex-col bg-sidebar md:flex", collapsed ? "w-[68px]" : "w-[240px]")}>
        <div className={cn("flex h-14 shrink-0 items-center", collapsed ? "justify-center px-2" : "px-5")}>
          <Brand compact={collapsed} />
        </div>
        <SidebarNav compact={collapsed} />
        <SidebarFooter compact={collapsed} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 px-4 md:pl-0 md:pr-5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" className="shrink-0 md:hidden" aria-label="Abrir menu">
                  <Menu className="h-4 w-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="flex w-[286px] flex-col bg-sidebar p-0 text-sidebar-foreground">
                <SheetTitle className="sr-only">Menu principal</SheetTitle>
                <div className="flex h-14 shrink-0 items-center px-5">
                  <Brand />
                </div>
                <SidebarNav onNavigate={() => setMobileOpen(false)} />
                <SidebarFooter />
              </SheetContent>
            </Sheet>

            <Button
              variant="ghost"
              size="icon"
              className="hidden shrink-0 text-muted-foreground hover:bg-foreground/[0.06] md:inline-flex"
              onClick={() => setCollapsed((value) => !value)}
              aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
              title={collapsed ? "Expandir menu" : "Recolher menu"}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>

            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Abrir busca e comandos"
              className="flex h-9 w-full max-w-sm cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-left">Buscar tela ou comando</span>
              <kbd className="hidden font-sans text-xs sm:inline">Ctrl K</kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <UpdatedAt value={pageUpdatedAt} loading={activeFetches > 0} className="hidden lg:inline-flex" />
            <SystemHealthPopover />
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-border bg-card md:rounded-tl-2xl md:border-l md:border-t">
          <div className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <Outlet />
          </div>
        </main>
      </div>
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        compact={compact}
        onToggleCompact={toggleCompact}
        onRefresh={refreshActiveData}
      />
    </div>
  );
}
