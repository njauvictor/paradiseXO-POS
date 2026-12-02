import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { DeleteIcon, RefreshCwIcon } from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { PosOperator } from "#/lib/posOperator";
import { setPosOperator } from "#/lib/posOperator";
import { getDeviceCredentials } from "#/lib/device";
import { firstZodMessage, pinSchema } from "#/lib/validation";
import { Button } from "#/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "#/components/ui/card";
import { Input } from "#/components/ui/input";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];

type PinExpectedRole = NonNullable<
  FunctionArgs<typeof api.pins.verifyPin>["expectedRole"]
>;

export function PosPinPad({
  expectedRole,
  onSuccess,
}: {
  expectedRole?: string;
  onSuccess: (operator: PosOperator) => void;
}) {
  const verifyPin = useMutation(api.pins.verifyPin);
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement>(null);

  // The PIN field is always live — staff just start typing. Refocus on
  // mount, on blur, and after every keypad tap.
  const refocus = () => {
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  useEffect(() => {
    refocus();
    // Keep focus if something else grabs it (dialog, devtools, etc.).
    const id = setInterval(() => {
      if (
        document.activeElement !== inputRef.current &&
        inputRef.current !== null &&
        !inputRef.current.disabled
      ) {
        inputRef.current.focus();
      }
    }, 500);
    return () => clearInterval(id);
   }, []);

  const lockedSeconds =
    lockedUntil !== null && lockedUntil > now
      ? Math.ceil((lockedUntil - now) / 1000)
      : 0;

  // Tick once a second while locked so the countdown updates.
  useEffect(() => {
    if (lockedSeconds === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lockedSeconds]);

  // Set the PIN and auto-submit the moment it reaches full length.
  const setPinAndMaybeSubmit = (next: string) => {
    const clean = next.replace(/\D/g, "").slice(0, PIN_LENGTH);
    setPin(clean);
    setError(null);
    if (clean.length === PIN_LENGTH && !pending && lockedSeconds === 0) {
      void submit(clean);
    }
  };

  const press = (key: string) => {
    if (pending || lockedSeconds > 0) return;
    setError(null);
    if (key === "C") {
      setPin("");
    } else if (key === "⌫") {
      setPin((p) => p.slice(0, -1));
    } else if (pin.length < PIN_LENGTH) {
      setPinAndMaybeSubmit(pin + key);
    }
  };

  const PIN_LENGTH = 4;

  const submit = async (value = pin) => {
    setError(null);
    const parsed = pinSchema.safeParse(value);
    if (!parsed.success) {
      setError(firstZodMessage(parsed.error));
      return;
    }
    setPending(true);
    try {
      const deviceCreds = getDeviceCredentials()
      const result = await verifyPin({
        pin: parsed.data,
        expectedRole: expectedRole as PinExpectedRole | undefined,
        deviceId: deviceCreds?.deviceId,
        deviceSecret: deviceCreds?.secret,
      });
      if (result.success) {
        const operator = result.operator;
        if (expectedRole !== undefined && operator.role !== expectedRole) {
          // Server enforces this too — never reveal who the PIN belongs to.
          setPin("");
          setError("Something went wrong. Please try again.");
          return;
        }
        setPin("");
        const full = {
          ...operator,
          sessionToken: result.sessionToken,
          sessionExpiresAt: result.expiresAt,
        };
        setPosOperator(full);
        onSuccess(full);
      } else if (result.lockedUntil !== undefined) {
        setLockedUntil(result.lockedUntil);
        setNow(Date.now());
        setPin("");
        setError("Too many failed attempts. Try again later.");
      } else if (result.wrongTerminal === true) {
        // Valid PIN, wrong station — the server logged the real reason;
        // the terminal just shows a generic failure.
        setPin("");
        setError("Something went wrong. Please try again.");
      } else {
        setPin("");
        setError("Invalid PIN.");
      }
    } catch (cause) {
      console.error("PIN verification failed:", cause);
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <Card className="relative mx-auto w-full max-w-sm border-zinc-300 bg-white shadow-2xl text-zinc-900">
      <CardHeader className="items-center text-center">
        <CardTitle>Enter your PIN</CardTitle>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Refresh"
          title="Refresh terminal"
          className="absolute right-3 top-3 size-8 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
          onClick={() => window.location.reload()}
        >
          <RefreshCwIcon className="size-4" /> 
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4">
      <div className="relative w-full">
  <div
    className="flex w-full justify-center gap-2.5"
    aria-hidden="true"
  >
    {Array.from({ length: PIN_LENGTH }, (_, i) => {
      const filled = i < pin.length;
      const active =
        i === pin.length && !pending && lockedSeconds === 0;

      return (
        <div
          key={i}
          className={`
            flex h-12 w-11 items-center justify-center
            rounded-xl transition-all duration-200
            ${
              filled
                ? "bg-zinc-200/80"
                : active
                  ? "bg-zinc-100 ring-1 ring-inset ring-zinc-400"
                  : "bg-zinc-100/50 ring-1 ring-inset ring-zinc-300"
            }
          `}
        >
          {filled && (
            <span className="size-2.5 rounded-full bg-primary shadow-sm" />
          )}
        </div>
      );
    })}
  </div>

  <Input
    ref={inputRef}
    aria-label="PIN entry"
    type="password"
    inputMode="numeric"
    autoFocus
    name="pos-pin-never-save"
    autoComplete="off"
    autoCorrect="off"
    autoCapitalize="off"
    spellCheck={false}
    data-lpignore="true"
    data-1p-ignore="true"
    data-form-type="other"
    value={pin}
    onChange={(e) => setPinAndMaybeSubmit(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === "Enter" && pin.length >= 4) void submit();
    }}
    className="absolute inset-0 h-full w-full cursor-text border-0 bg-transparent text-transparent opacity-0 shadow-none outline-none ring-0 focus-visible:border-0 focus-visible:ring-0"
    style={{ color: "transparent", caretColor: "transparent" }}
    placeholder=""
    disabled={pending || lockedSeconds > 0}
    onBlur={refocus}
  />
</div>
        {/* On-screen keypad is desktop-only — on mobile the invisible input
            already summons the native numeric keypad, and showing both
            clutters the screen. */}
        <div className="hidden w-full grid-cols-3 gap-2 sm:grid">
          {KEYS.map((key) => (
            <Button
              key={key}
              type="button"
              variant={key === "C" || key === "⌫" ? "outline" : "secondary"}
              className="h-12 text-lg"
              disabled={pending || lockedSeconds > 0}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                press(key);
                refocus();
              }}
            >
              {key === "⌫" ? <DeleteIcon className="size-5" /> : key}
            </Button>
          ))}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {lockedSeconds > 0
              ? `Locked — try again in ${lockedSeconds}s.`
              : error}
          </p>
        ) : null}
        <div className="flex w-full gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            disabled={pending}
            onClick={() => setPin("")}
          >
            Clear
          </Button>
          <Button
            type="button"
            className="flex-1"
            disabled={pending || pin.length < 4 || lockedSeconds > 0}
            onClick={() => void submit()}
          >
            {pending ? "Checking…" : "Unlock"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
