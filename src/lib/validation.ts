import { z } from "zod";

// Matches MIN_PASSWORD_LENGTH in convex/auth.ts — the password component's
// hard floor is 8, so this can't go lower.
export const MIN_PASSWORD_LENGTH = 8;

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your email or username"),
  password: z.string().min(1, "Enter your password"),
});

export const signUpSchema = z
  .object({
    // Email or provisioned username — the server resolves and validates it.
    username: z.string().trim().min(1, "Enter your email or username"),
    password: z
      .string()
      .min(
        MIN_PASSWORD_LENGTH,
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      ),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

export const resetRequestSchema = z.object({
  username: z.string().trim().min(1, "Enter your email or username"),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: z
      .string()
      .min(
        MIN_PASSWORD_LENGTH,
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      ),
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "New password must be different from your current password",
    path: ["newPassword"],
  });

export const tempPasswordSchema = z
  .string()
  .min(
    MIN_PASSWORD_LENGTH,
    `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
  );

export const staffAccountSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(30, "Username must be at most 30 characters")
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
      "Username can only contain letters, numbers, dots, dashes and underscores",
    ),
  displayName: z.string().trim().min(1, "Enter a display name"),
  email: z
    .string()
    .trim()
    .email("Enter a valid email address")
    .optional()
    .or(z.literal("")),
  role: z.enum([
    "super-admin",
    "admin",
    "manager",
    "supervisor",
    "accountant",
    "waiter",
    "counter",
  ]),
});

export const staffAccountUpdateSchema = z.object({
  displayName: z.string().trim().min(1, "Enter a display name"),
  email: z
    .string()
    .trim()
    .email("Enter a valid email address")
    .optional()
    .or(z.literal("")),
  role: z.enum([
    "super-admin",
    "admin",
    "manager",
    "supervisor",
    "accountant",
    "waiter",
    "counter",
  ]),
  status: z.enum(["available", "claimed", "disabled"]),
});

export const pinSchema = z
  .string()
  .regex(/^\d{4}$/, "PIN must be exactly 4 digits");

export const setPinSchema = z
  .object({
    pin: pinSchema,
    confirmPin: z.string(),
  })
  .refine((data) => data.pin === data.confirmPin, {
    message: "PINs don't match",
    path: ["confirmPin"],
  });

export function firstZodMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Please check the form and try again.";
}
