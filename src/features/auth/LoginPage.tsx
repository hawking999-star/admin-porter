import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

const REMEMBERED_EMAIL_KEY = "ptm-admin:remembered-email";

function loginErrorMessage(error: { code?: string; message: string }): string {
  if (error.code === "invalid_credentials" || /invalid login credentials/i.test(error.message)) return "E-mail ou senha incorretos.";
  if (error.code === "email_not_confirmed") return "Este e-mail ainda não foi confirmado.";
  if (/rate limit/i.test(error.message)) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (/fetch|network/i.test(error.message)) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return error.message;
}

export function LoginPage() {
  const rememberedEmail = localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "";
  const [email, setEmail] = useState(rememberedEmail);
  const [password, setPassword] = useState("");
  const [rememberAccess, setRememberAccess] = useState(Boolean(rememberedEmail));
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    const cleanEmail = email.trim();
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    setLoading(false);

    if (error) {
      toast.error("Não foi possível entrar", { description: loginErrorMessage(error) });
      return;
    }

    if (rememberAccess) localStorage.setItem(REMEMBERED_EMAIL_KEY, cleanEmail);
    else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  };

  return (
    <main className="grid min-h-svh bg-card lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="hidden flex-col justify-between bg-board p-12 text-board-foreground lg:flex xl:p-16">
        <p className="text-lg font-semibold text-success">PTM</p>
        <div>
          <h1 className="max-w-[14ch] text-5xl font-semibold leading-[1.05] xl:text-6xl">A trilha de quem cuida da portaria.</h1>
          <p className="mt-6 max-w-[46ch] text-lg leading-relaxed text-board-muted">
            Veja quem está no turno, aprove playlists e acompanhe os desafios do Porter Music.
          </p>
        </div>
        <p className="text-sm text-board-muted">Acesso restrito a administradores.</p>
      </section>

      <section className="flex min-h-svh items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <h2 className="text-[28px] font-semibold leading-9 text-foreground">Entrar no Porter Music Admin</h2>

          <form onSubmit={onSubmit} className="mt-8 space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11" required />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Senha</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-11 pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm text-muted-foreground">
              <input type="checkbox" checked={rememberAccess} onChange={(event) => setRememberAccess(event.target.checked)} className="h-4 w-4 accent-primary" />
              Lembrar meu e-mail
            </label>

            <Button type="submit" className="h-11 w-full" disabled={loading}>
              {loading ? "Entrando…" : "Entrar"}
            </Button>
          </form>
        </div>
      </section>
    </main>
  );
}
