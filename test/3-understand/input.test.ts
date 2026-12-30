import { describe, expect, it } from "vitest";
import { parseInput, toFieldValue } from "../../packages/core/src/input.js";

const today = new Date(2026, 11, 22);

describe("form commands", () => {
  it.each([
    ["next field", { kind: "move", by: 1 }], ["go to the previous field", { kind: "move", by: -1 }], ["press enter", { kind: "key", key: "Enter" }], ["please hit the escape key", { kind: "key", key: "Escape" }],
    ["press down arrow", { kind: "key", key: "ArrowDown" }], ["press arrow up", { kind: "key", key: "ArrowUp" }], ["submit the form", { kind: "submit" }], ["Undo that.", { kind: "undo" }], ["clear this field", { kind: "clear" }], ["clear my name", { kind: "clear", field: "name" }],
    ["go to the email field", { kind: "focus", field: "email" }], ["untick send me news", { kind: "check", on: false, name: "send me news", sure: true }], ["turn on dark mode", { kind: "check", on: true, name: "dark mode", sure: true }],
  ])("%s", (said, want) => expect(parseInput(said)).toEqual(want));

  it("keeps capitals, and offers every way to split the sentence", () => {
    expect(parseInput("can you type Meet me in Paris in the message box please")).toMatchObject({ kind: "fill", replace: false, pairs: [{ value: "Meet me", field: "Paris in the message" }, { value: "Meet me in Paris", field: "message" }] });
    expect(parseInput("change city to New Delhi")).toMatchObject({ kind: "fill", replace: true, pairs: [{ value: "New Delhi", field: "city" }] });
  });

  it("copes with a pause after the verb, and with \"in\" heard as \"and\"", () => {
    expect(parseInput("Type. I would like bread in message.")).toMatchObject({ kind: "fill", pairs: [{ value: "I would like bread", field: "message" }] });
    expect(parseInput("Type telegram and filter apps.")).toMatchObject({ kind: "fill", pairs: [], loose: [{ value: "telegram", field: "filter apps" }] });
  });

  it.each(["open pricing", "click monthly", "go back", "add the lantern to my cart", "press the checkout button", "search for red shoes", "log out"])("leaves %s to the other rules", (said) => expect(parseInput(said)).toBeUndefined());
});

describe("spoken values", () => {
  it.each([
    ["email", "john at gmail dot com", "john@gmail.com"], ["email", "John.Smith@Gmail.com", "john.smith@gmail.com"], ["email", "asha underscore rao at the rate yahoo dot co dot in", "asha_rao@yahoo.co.in"], ["email", "john", undefined],
    ["tel", "98765 43210", "9876543210"], ["tel", "plus 91 98765-43210", "+919876543210"], ["tel", "nine eight double seven one", "98771"], ["tel", "call me", undefined],
    ["number", "twenty five", "25"], ["number", "3.5", "3.5"], ["number", "three point one four", "3.14"], ["number", "minus 5", "-5"], ["number", "1,250", "1250"], ["number", "very old", undefined],
    ["date", "5th of March 2027", "2027-03-05"], ["date", "March 5 2027", "2027-03-05"], ["date", "tomorrow", "2026-12-23"], ["date", "January 3rd", "2027-01-03"], ["date", "31 February 2027", undefined], ["date", "3/4/2027", undefined],
    ["time", "3:30 pm", "15:30"], ["time", "12 am", "00:00"], ["time", "9 o'clock", "09:00"], ["time", "15:45", "15:45"], ["time", "25:00", undefined],
    ["url", "example dot com slash about", "https://example.com/about"], ["text", "Hello, World", "Hello, World"], ["color", "red", undefined],
  ])("%s: %s", (type, said, want) => expect(toFieldValue(type, said, today)).toBe(want));
});
