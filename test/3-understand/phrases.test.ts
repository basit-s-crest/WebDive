import { describe, expect, it } from "vitest";
import { missing, searchWords, spot, withoutName } from "../../packages/core/src/phrases.js";

const field = (...names: string[]) => ({ names });
const FORM = [field("First Name", "first Name"), field("Last Name"), field("Email Address", "email"), field("Contact Number", "mobile No"), field("Date of birth"), field("Role"), field("Type"), field("Message")];
const spotted = (text: string) => Object.fromEntries((spot(text, FORM, (f) => f.names[0] === "Message")?.parts ?? []).map((p) => [p.fields.map((f) => f.names[0]).join("|"), p.value]));

describe("finding fields in a sentence", () => {
  it.each([
    "in first name add John", "in first name and John", "ok in first name add John", "in the first name field type John", "first name John", "first name is John", "my first name is John", "first name should be John",
    "fill first name John", "fill in first name with John", "add first name John", "enter first name as John", "add John in first name", "add John to first name", "please add John to the first name field", "John in first name", "put John in my first name",
  ])("%s", (said) => expect(spotted(said)).toEqual({ "First Name": "John" }));

  it.each([
    ["date of birth select 20 August 2024", { "Date of birth": "20 August 2024" }], ["contact number 98765 43210", { "Contact Number": "98765 43210" }], ["mobile number is 98765", { "Contact Number": "98765" }],
    ["email address john at example dot com", { "Email Address": "john at example dot com" }], ["select role user", { Role: "user" }], ["role select admin", { Role: "admin" }], ["type is normal user", {}], ["first name", { "First Name": "" }], ["in first name add", { "First Name": "" }],
    ["name is John", {}], ["in name add John", { "First Name|Last Name": "John" }],
  ])("%s", (said, want) => expect(spotted(said)).toEqual(want));

  it("fills several fields from one sentence", () => {
    expect(spotted("first name John last name Smith email john at example dot com role user")).toEqual({ "First Name": "John", "Last Name": "Smith", "Email Address": "john at example dot com", Role: "user" });
    expect(spotted("in first name add John and in last name add Smith")).toEqual({ "First Name": "John", "Last Name": "Smith" });
    expect(spotted("in message add my last name is Smith")).toEqual({ Message: "my last name is Smith" });
  });

  it("knows whose it is", () => expect(spotted("her email is asha at example dot com")).toEqual({ "Email Address": "asha at example dot com" }));

  it.each(["open projects", "message me when the report is ready", "it is raining today", "go back"])("leaves %s alone", (said) => expect(spotted(said)).toEqual({}));

  it("knows which field was missing", () => {
    expect(missing("in nickname add John")).toBe("nickname");
    expect(missing("in my opinion this is good")).toBeUndefined();
  });
  it("drops the words for a name", () => {
    expect(withoutName("my name is John", ["First Name"])).toBe("John");
    expect(withoutName("my name is John", ["Message"])).toBe("my name is John");
  });
});

describe("what to search for", () => {
  it.each([
    ["project xyz", "xyz"], ["the project xyz", "xyz"], ["project called xyz", "xyz"], ["projects xyz", "xyz"], ["projects for xyz", "xyz"], ["project name xyz", "xyz"], ["franklin forest project", "franklin forest"], ["franklin forest", "franklin forest"], ["project", "project"], ["the hub", "the hub"], ["user david", "user david"],
  ])("%s", (said, want) => { expect(searchWords(said, ["Search projects..."], [])).toBe(want); expect(searchWords(said, ["Search..."], ["/projects"])).toBe(want); });
  it("handles people, and leaves shop words alone", () => {
    expect(searchWords("person john", ["Search by name, email, or phone..."], ["/people"])).toBe("john");
    expect(searchWords("shoe laces", ["Search"], ["/shoes"])).toBe("shoe laces");
  });
});
