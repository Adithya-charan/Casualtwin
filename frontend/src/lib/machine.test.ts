import { beforeEach, describe, expect, it } from "vitest";
import { PRIMARY_MACHINE, activeMachine, rememberMachine, withMachine } from "./machine";

describe("machine selection", () => {
  beforeEach(() => sessionStorage.clear());

  it("defaults to the primary machine and leaves URLs untouched", () => {
    expect(activeMachine()).toBe(PRIMARY_MACHINE);
    expect(withMachine("/status")).toBe("/status");
  });

  it("adds the machine parameter for other machines, with ? or & as needed", () => {
    rememberMachine("M-02");
    expect(activeMachine()).toBe("M-02");
    expect(withMachine("/status")).toBe("/status?machine=M-02");
    expect(withMachine("/graph?source=live")).toBe("/graph?source=live&machine=M-02");
    expect(withMachine("/ws/stream")).toBe("/ws/stream?machine=M-02");
  });

  it("never scopes line-wide endpoints to a machine", () => {
    rememberMachine("M-03");
    for (const p of ["/machines", "/machines/M-02/start", "/hierarchy", "/health", "/fleet?machine=M-3&gain=2"]) expect(withMachine(p)).toBe(p);
  });

  it("returns to the primary machine when asked", () => {
    rememberMachine("M-02");
    rememberMachine(PRIMARY_MACHINE);
    expect(activeMachine()).toBe(PRIMARY_MACHINE);
  });
});
