/** FAB と AiChat 初回チップを揃える（文言はプロンプトとして API に渡る） */
export const AI_INITIAL_CHIPS = [
  '今の内容を要約して',
  '重要ポイントは？',
  '用語を解説して',
  '理解確認を出して',
] as const;

/** 最終回答の下に出すフォローアップ（文言統一: 短く / 詳しく / 例） */
export const AI_FOLLOWUP_CHIPS = [
  '短くまとめて',
  'もっと詳しく教えて',
  '具体例を挙げて',
  '関連する話を教えて',
] as const;

/** 動画上の ? FAB に出す件数（多すぎるとポップアップが縦に伸びる） */
export const AI_FAB_CHIP_COUNT = 4;
