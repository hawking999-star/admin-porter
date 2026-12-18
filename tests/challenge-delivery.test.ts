import assert from "node:assert/strict";
import test from "node:test";
import { describeDelivery } from "../src/features/challenges/delivery.ts";

const units = [{ id: "u1", name: "Um" }, { id: "u2", name: "Dois" }];
const challenge = (id: string, status: string, unit_id: string | null, updated_at = "2026-10-18T15:07:00Z") => ({ id, status, unit_id, updated_at });

test("tudo inativo: avisa que parou, desde quando, e reativa só os inativos", () => {
  const result = describeDelivery([
    challenge("a", "inactive", "u1", "2026-10-17T10:00:00Z"),
    challenge("b", "inactive", "u1"),
    challenge("c", "draft", "u1"),
    challenge("d", "archived", "u1"),
  ], units);
  assert.equal(result.state, "stopped");
  assert.equal(result.stoppedSince, "2026-10-18T15:07:00Z");
  assert.deepEqual(result.inactiveIds, ["a", "b"]);
});

test("aponta o condomínio que ficou sem desafio", () => {
  const result = describeDelivery([challenge("a", "active", "u1")], units);
  assert.equal(result.state, "partial");
  assert.deepEqual(result.unitsWithout.map((unit) => unit.id), ["u2"]);
});

test("um desafio geral atende todos os condomínios", () => {
  assert.equal(describeDelivery([challenge("a", "active", null)], units).state, "running");
});

test("desafio ativo só em condomínio desativado não chega a ninguém", () => {
  assert.equal(describeDelivery([challenge("a", "active", "antigo")], units).state, "stopped");
});

test("sem desafios cadastrados não há o que avisar", () => {
  assert.equal(describeDelivery([], units).state, "empty");
});
