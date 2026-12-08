"use client";

import type { SomAlarme } from "./types";

/**
 * Alarme sonoro da própria página (Web Audio, sem arquivo de som): sirene, bipe e campainha,
 * os mesmos sons da extensão. O navegador só libera áudio depois de um clique/tecla do usuário na página;
 * por isso `prepararAudio` fica escutando o primeiro gesto e `audioPronto` diz se já dá para tocar.
 */

const MAX_MS = 3 * 60 * 1000; // a repetição para sozinha depois de 3 minutos
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let aoParar: (() => void) | null = null;

function contexto(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx || ctx.state === "closed") ctx = new Ctor();
  return ctx;
}

/** Já dá para tocar som? (o navegador só libera depois de um gesto do usuário na página) */
export function audioPronto(): boolean {
  return !!ctx && ctx.state === "running";
}

/** Escuta o primeiro clique/tecla na página e libera o áudio. Devolve a função que cancela a escuta. */
export function prepararAudio(aoLiberar?: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const liberar = () => {
    const c = contexto();
    if (!c) return;
    void c.resume().then(() => { if (c.state === "running") aoLiberar?.(); }).catch(() => {});
  };
  liberar(); // se o usuário já interagiu com a página antes, o navegador libera sem esperar novo clique
  const eventos = ["pointerdown", "keydown", "touchstart"] as const;
  for (const e of eventos) window.addEventListener(e, liberar, { passive: true });
  return () => { for (const e of eventos) window.removeEventListener(e, liberar); };
}

function tom(c: AudioContext, destino: GainNode, tipo: OscillatorType, freq: number, inicio: number, dur: number, pico: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = tipo;
  o.frequency.setValueAtTime(freq, inicio);
  g.gain.setValueAtTime(0.0001, inicio);
  g.gain.exponentialRampToValueAtTime(pico, inicio + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, inicio + dur);
  o.connect(g).connect(destino);
  o.start(inicio);
  o.stop(inicio + dur + 0.05);
}

// Cada padrão agenda um ciclo e devolve a duração dele em ms.
const PADROES: Record<SomAlarme, (c: AudioContext, d: GainNode, t: number) => number> = {
  sirene: (c, d, t) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(650, t);
    o.frequency.linearRampToValueAtTime(1250, t + 0.6);
    o.frequency.linearRampToValueAtTime(650, t + 1.2);
    o.frequency.linearRampToValueAtTime(1250, t + 1.8);
    o.frequency.linearRampToValueAtTime(650, t + 2.4);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.05);
    g.gain.setValueAtTime(0.35, t + 2.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    o.connect(g).connect(d);
    o.start(t);
    o.stop(t + 2.45);
    return 2600;
  },
  bipe: (c, d, t) => {
    for (let i = 0; i < 3; i++) tom(c, d, "square", 1000, t + i * 0.25, 0.15, 0.3);
    return 1600;
  },
  campainha: (c, d, t) => {
    tom(c, d, "sine", 880, t, 1.0, 0.6);
    tom(c, d, "sine", 1760, t, 0.6, 0.15);
    tom(c, d, "sine", 660, t + 0.45, 1.2, 0.6);
    tom(c, d, "sine", 1320, t + 0.45, 0.7, 0.15);
    return 2200;
  },
};

/** Para o som (e avisa quem estava esperando o fim). */
export function pararAlarme() {
  if (loopTimer) { clearTimeout(loopTimer); loopTimer = null; }
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  if (master) { try { master.gain.value = 0; } catch { /* já fechado */ } master = null; }
  const f = aoParar;
  aoParar = null;
  f?.();
}

/**
 * Toca o alarme. Sem repetir: 2 ciclos. Repetindo: até silenciar (no máximo 3 min).
 * Devolve false se o navegador ainda não liberou o áudio (nada é tocado).
 */
export function tocarAlarme(opcoes: { tipo: SomAlarme; volume: number; repetir: boolean }, aoTerminar?: () => void): boolean {
  if (!audioPronto() || !ctx) return false;
  pararAlarme();
  const c = ctx;
  const m = c.createGain();
  m.gain.value = Math.max(0.05, Math.min(1, Number(opcoes.volume) || 0.8));
  m.connect(c.destination);
  master = m;
  aoParar = aoTerminar ?? null;
  const padrao = PADROES[opcoes.tipo] ?? PADROES.sirene;
  const ciclos = opcoes.repetir ? Infinity : 2;
  let feitos = 0;
  const ciclo = () => {
    if (master !== m) return;
    const dur = padrao(c, m, c.currentTime + 0.05);
    feitos++;
    loopTimer = setTimeout(feitos >= ciclos ? pararAlarme : ciclo, dur);
  };
  ciclo();
  if (opcoes.repetir) stopTimer = setTimeout(pararAlarme, MAX_MS);
  return true;
}
