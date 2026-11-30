import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconClock, IconLock } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import { parseCents } from "#/lib/format"
import type { PosShift } from "#/components/pos/posShared"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ShiftRegister } from "#/components/pos/ShiftRegister"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

// Compact shift indicator + open/close cash reconciliation.
export function ShiftBar({ sessionToken }: { sessionToken?: string }) {
  const shift = useQuery(
    api.shifts.myShift,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosShift | null | undefined

  const [open, setOpen] = React.useState<"open" | "close" | null>(null)
  const [amount, setAmount] = React.useState("")
  const [pending, setPending] = React.useState(false)

  const openShift = useMutation(api.shifts.openShift)
  const closeShift = useMutation(api.shifts.closeShift)

  const submit = async () => {
    // Opening float is optional — empty means 0. Counted cash at close
    // must always be entered.
    const cents =
      open === "open" && amount.trim() === "" ? 0 : parseCents(amount)
    if (cents === null) {
      toast.error("Enter a valid amount")
      return
    }
    setPending(true)
    try {
      if (open === "open") {
        await openShift({ sessionToken, openingFloatCents: cents })
        toast.success("Shift opened")
      } else {
        await closeShift({ sessionToken, countedCents: cents })
        toast.success("Shift closed — cash reconciled")
      }
      setOpen(null)
      setAmount("")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  if (shift === undefined) return null

  const scheduled = shift?.status === "scheduled"

  return (
    <>
      {shift === null ? (
        <Button size="sm" variant="outline" className="h-9" onClick={() => setOpen("open")}>
          <IconClock /> Start shift
        </Button>
      ) : scheduled ? (
        <Button size="sm" className="h-9" onClick={() => setOpen("open")}>
          <IconClock /> Start scheduled shift
        </Button>
      ) : (
        <Button size="sm" variant="outline" className="h-9" onClick={() => setOpen("close")}>
          <IconLock /> End shift
        </Button>
      )}

      <Dialog
        open={open !== null}
        onOpenChange={(o) => {
          if (!o) {
            setOpen(null)
            setAmount("")
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {open === "open" ? "Start shift" : "End shift"}
            </DialogTitle>
            <DialogDescription>
              {open === "open"
                ? scheduled
                  ? `You're rostered for ${shift.shiftDate ?? "today"} — enter the opening cash float to start.`
                  : "Enter the opening cash float in the drawer."
                : "Review the shift register, count the physical cash and enter it — the system shows expected cash and variance."}
            </DialogDescription>
          </DialogHeader>
          {open === "close" ? (
            <ShiftRegister sessionToken={sessionToken} />
          ) : null}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shift-amount">
                {open === "open" ? "Opening float (KES)" : "Counted cash (KES)"}
              </Label>
              <Input
                id="shift-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={open === "open" ? "0.00 (optional)" : "0.00"}
                required={open === "close"}
                disabled={pending}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(null)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : open === "open" ? "Start" : "End shift"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
