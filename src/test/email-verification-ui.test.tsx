import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const auth = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("next-auth/react", () => ({ signIn: auth.signIn }));

import { SignInForm } from "@/components/sign-in-form";
import { RegisterForm } from "@/components/register-form";
import { VerifyEmail } from "@/components/verify-email";

const fetchMock = vi.fn();
const urlsCalled = () => fetchMock.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
});
afterEach(cleanup);

describe("sign-in form", () => {
  const submit = (email = "ana@example.com") => {
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  };

  it("asks the person to confirm their email, and can send the link again", async () => {
    auth.signIn.mockResolvedValue({ error: "CredentialsSignin", code: "email_not_verified" });
    render(<SignInForm />);
    submit();
    const note = await screen.findByTestId("needs-confirmation");
    expect(note.textContent).toContain("confirm your email address");
    expect(screen.queryByText("Invalid email or password.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Send the link again" }));
    expect(await screen.findByText(/We sent a new link/)).toBeTruthy();
    expect(urlsCalled()).toEqual(["/api/auth/resend-verification"]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "ana@example.com" });
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("still says 'invalid email or password' for an ordinary failure", async () => {
    auth.signIn.mockResolvedValue({ error: "CredentialsSignin", code: "credentials" });
    render(<SignInForm />);
    submit();
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
    expect(screen.queryByTestId("needs-confirmation")).toBeNull();
  });

  it("goes to the dashboard when sign-in works", async () => {
    auth.signIn.mockResolvedValue({ error: undefined });
    render(<SignInForm />);
    submit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"));
  });
});

describe("sign-up form", () => {
  const fillAndSubmit = async () => {
    fireEvent.change(screen.getByLabelText("Full Name"), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: " Ana@Example.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a-long-password-1" } });
    fireEvent.keyDown(screen.getByLabelText("Your currency"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /EUR/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  };

  it("asks the person to check their email instead of signing them in, when confirmation is required", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, verificationRequired: true }) });
    render(<RegisterForm />);
    await fillAndSubmit();
    const panel = await screen.findByTestId("check-your-email");
    expect(panel.textContent).toContain("ana@example.com");
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send the link again" })).toBeTruthy();
  });

  it("signs the person in straight away when confirmation is not required", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, verificationRequired: false }) });
    auth.signIn.mockResolvedValue({});
    render(<RegisterForm />);
    await fillAndSubmit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"));
    expect(auth.signIn).toHaveBeenCalled();
    expect(screen.queryByTestId("check-your-email")).toBeNull();
  });
});

describe("confirmation page", () => {
  it("confirms once and says so", async () => {
    render(<VerifyEmail token="abc" />);
    expect(await screen.findByTestId("verify-done")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token: "abc" });
  });

  it("says the link is no good when the server refuses it", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    render(<VerifyEmail token="old" />);
    expect(await screen.findByTestId("verify-failed")).toBeTruthy();
  });

  it("does not call the server when there is no token", async () => {
    render(<VerifyEmail token="" />);
    expect(screen.getByTestId("verify-failed")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says the link is no good if the request itself fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    render(<VerifyEmail token="abc" />);
    expect(await screen.findByTestId("verify-failed")).toBeTruthy();
  });
});
