/* app/js/views/plan-changes.js: lines of the plan's change history.
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "ルールで自動下書きを作成": ["Draft made by rules", "按规则自动生成草稿", "依規則自動產生草稿", "규칙으로 초안 자동 작성", "Tự động tạo bản nháp theo quy tắc", "Borrador creado con reglas", "Rascunho criado por regras", "Entwurf nach Regeln erstellt", "Brouillon créé selon les règles"],
  "画面で自動の下書きをこのまま確定": ["On screen: accepted the draft as it is", "在界面上：直接确认草稿", "在畫面上：直接確認草稿", "화면에서: 초안을 그대로 확정", "Trên màn hình: chấp nhận bản nháp như hiện có", "En pantalla: borrador aceptado tal cual", "Na tela: rascunho aceito como está", "Am Bildschirm: Entwurf unverändert übernommen", "À l’écran : brouillon accepté tel quel"],
  "画面で朝の確認（変更なし）": ["On screen: morning check-in (no changes)", "在界面上：早间确认（无更改）", "在畫面上：早間確認（無變更）", "화면에서: 아침 확인(변경 없음)", "Trên màn hình: kiểm tra buổi sáng (không thay đổi)", "En pantalla: revisión matinal (sin cambios)", "Na tela: revisão matinal (sem alterações)", "Am Bildschirm: Morgencheck (keine Änderungen)", "À l’écran : point du matin (aucun changement)"],
  "「今週」で {0} を追加（{1}–{2}）": ["This week: added {0} ({1}–{2})", "本周：添加了 {0}（{1}–{2}）", "本週：新增了 {0}（{1}–{2}）", "이번 주: {0} 추가({1}–{2})", "Tuần này: đã thêm {0} ({1}–{2})", "Esta semana: se añadió {0} ({1}–{2})", "Esta semana: {0} adicionado ({1}–{2})", "Diese Woche: {0} hinzugefügt ({1}–{2})", "Cette semaine : {0} ajouté ({1}–{2})"],
  "「今週」で {0} を移動（{1} → {2}）": ["This week: moved {0} ({1} → {2})", "本周：移动了 {0}（{1} → {2}）", "本週：移動了 {0}（{1} → {2}）", "이번 주: {0} 이동({1} → {2})", "Tuần này: đã chuyển {0} ({1} → {2})", "Esta semana: se movió {0} ({1} → {2})", "Esta semana: {0} movido ({1} → {2})", "Diese Woche: {0} verschoben ({1} → {2})", "Cette semaine : {0} déplacé ({1} → {2})"],
  "{0}「{1}」に {2} を付けた（作業の記録から）": ["Linked {2} to {0} “{1}” from the work log", "根据工作记录，将 {2} 关联到 {0}“{1}”", "依工作記錄，將 {2} 連結到 {0}「{1}」", "작업 기록에서 {0} ‘{1}’에 {2} 연결", "Đã gắn {2} vào {0} “{1}” từ nhật ký công việc", "{2} vinculada a {0} «{1}» desde el registro de trabajo", "{2} vinculada a {0} “{1}” pelo registro de trabalho", "{2} aus dem Arbeitsprotokoll mit {0} „{1}“ verknüpft", "{2} associée à {0} « {1} » depuis le journal de travail"],
  "画面で {0}": ["On screen: {0}", "在界面上：{0}", "在畫面上：{0}", "화면에서: {0}", "Trên màn hình: {0}", "En pantalla: {0}", "Na tela: {0}", "Am Bildschirm: {0}", "À l’écran : {0}"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
