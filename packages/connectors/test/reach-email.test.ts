import { createTransport } from "nodemailer";
import { describe, expect, it } from "vitest";
import { classifyMailError, createMailer, parseAddress, smtpConfig, smtpProblems, type MailTransport } from "../src/email";

describe("SMTP settings", () => {
  it("reads .env and explains what's missing", () => {
    expect(smtpConfig({})).toBeNull();
    expect(smtpProblems({}).join(" ")).toMatch(/SMTP_HOST.*MAIL_FROM/);
    const gmail = smtpConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_USER: "me@gmail.com", SMTP_PASS: "app pass", MAIL_FROM: "Acme <me@gmail.com>" });
    expect(gmail).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true, fromName: "Acme", fromAddress: "me@gmail.com" });
    expect(smtpConfig({ SMTP_HOST: "h", MAIL_FROM: "a@b.co" })).toMatchObject({ port: 587, secure: false, fromName: "" });
    expect(smtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "true", MAIL_FROM: "a@b.co" })?.secure).toBe(true);
    expect(smtpProblems({ SMTP_HOST: "h", MAIL_FROM: "nonsense" })[0]).toMatch(/should look like/);
    expect(parseAddress('"Acme News" <news@acme.example>')).toEqual({ name: "Acme News", address: "news@acme.example" });
  });
});

describe("sending", () => {
  it("builds a real message with the unsubscribe headers and no tracking", async () => {
    const json = createTransport({ jsonTransport: true }) as unknown as MailTransport;
    let raw = "";
    const transport: MailTransport = {
      async sendMail(m) {
        const info = (await json.sendMail(m)) as { messageId?: string; message?: string };
        raw = String(info.message);
        return info;
      },
    };
    const mailer = createMailer({ SMTP_HOST: "h", MAIL_FROM: "Acme <news@acme.example>" }, transport);
    await mailer.send({
      to: "ann@example.com",
      subject: "Hello",
      text: "Hi",
      html: "<p>Hi</p>",
      fromName: "Acme Weekly",
      replyTo: "hello@acme.example",
      headers: { "List-Unsubscribe": "<https://x.example/unsubscribe?token=t>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    const msg = JSON.parse(raw);
    expect(msg.from).toEqual({ address: "news@acme.example", name: "Acme Weekly" });
    expect(msg.headers["List-Unsubscribe"]).toBe("<https://x.example/unsubscribe?token=t>");
    expect(msg.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(msg.replyTo).toEqual([{ address: "hello@acme.example", name: "" }]);
  });

  it("sorts errors into transient, permanent and fatal", () => {
    expect(classifyMailError(Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 })).kind).toBe("fatal");
    expect(classifyMailError(Object.assign(new Error("x"), { responseCode: 421, response: "421 4.7.0 Try again later" })).kind).toBe("transient");
    expect(classifyMailError(Object.assign(new Error("x"), { responseCode: 550, response: "550 5.1.1 User unknown" })).kind).toBe("permanent");
    expect(classifyMailError(Object.assign(new Error("x"), { responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" })).kind).toBe("fatal");
    expect(classifyMailError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNECTION" })).kind).toBe("transient");
  });
});

describe("TLS", () => {
  it("always uses TLS on port 465", () => {
    expect(smtpConfig({ SMTP_HOST: "h", SMTP_PORT: "465", SMTP_SECURE: "false", MAIL_FROM: "a@b.co" })?.secure).toBe(true);
    expect(smtpConfig({ SMTP_HOST: "h", SMTP_PORT: "587", SMTP_SECURE: "false", MAIL_FROM: "a@b.co" })?.secure).toBe(false);
  });
});
