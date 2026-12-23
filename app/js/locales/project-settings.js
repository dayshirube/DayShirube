/* Project settings messages. The columns follow the UI language order. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "プロジェクトを追加": ["Add project", "添加项目", "新增專案", "프로젝트 추가", "Thêm dự án", "Añadir proyecto", "Adicionar projeto", "Projekt hinzufügen", "Ajouter un projet"],
  "プロジェクトを編集": ["Edit project", "编辑项目", "編輯專案", "프로젝트 편집", "Sửa dự án", "Editar proyecto", "Editar projeto", "Projekt bearbeiten", "Modifier le projet"],
  "作業フォルダ（{0}件）": ["Work folders ({0})", "工作文件夹（{0} 个）", "工作資料夾（{0} 個）", "작업 폴더({0}개)", "Thư mục làm việc ({0})", "Carpetas de trabajo ({0})", "Pastas de trabalho ({0})", "Arbeitsordner ({0})", "Dossiers de travail ({0})"],
  "プロジェクトがありません": ["No projects", "没有项目", "沒有專案", "프로젝트가 없습니다", "Chưa có dự án", "No hay proyectos", "Nenhum projeto", "Keine Projekte", "Aucun projet"],
  "「{0}」の登録を外す": ["Unregister {0}", "取消登记 {0}", "取消登記 {0}", "{0} 등록 해제", "Hủy đăng ký {0}", "Quitar el registro de {0}", "Remover o registro de {0}", "Registrierung von {0} aufheben", "Retirer {0} des dossiers enregistrés"],
  "オレンジ": ["Orange", "橙色", "橙色", "주황", "Cam", "Naranja", "Laranja", "Orange", "Orange"],
})) {
  UI_MESSAGES_EN[key] = en;
  UI_TRANSLATIONS[key] = rest;
}
