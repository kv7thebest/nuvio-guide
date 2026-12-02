import test from "node:test";
import assert from "node:assert/strict";
import { extractDetailStadium } from "./collect-events.js";

test("extrai o nome do estádio da seção Informações da partida", () => {
  const html = `
    <main>
      <section>
        <h2>Informações</h2>
        <p>Brasileirão Série A · Rodada 30</p>
        <p>Domingo, 11 de outubro de 2026, 17:30</p>
        <p>Estádio do Maracanã, Rio de Janeiro</p>
        <p>Árbitro: Rafael Rodrigo Klein, Brazil</p>
      </section>
    </main>`;
  assert.equal(extractDetailStadium(html), "Estádio do Maracanã");
});

test("não inventa estádio quando a informação não está disponível", () => {
  const html = "<main><h2>Informações</h2><p>Data: 02/12</p><p>Hora: 15:00</p></main>";
  assert.equal(extractDetailStadium(html), null);
});
