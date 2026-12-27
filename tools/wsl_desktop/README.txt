DayShirube (WSL) — Windows 11 x64 / Ubuntu 24.04 / WSL 2 + WSLg
試験版・オンラインインストーラー

1. 準備する
   既に Ubuntu 24.04 の WSL 2 があるなら、そのまま使えます。
   まだの場合は、Windows の管理者用 PowerShell で次を実行してください。
      wsl --install -d Ubuntu-24.04
   求められたら Windows を再起動し、Ubuntu でユーザー名とパスワードを作ります。
   Windows で「wsl -l -v」を実行し、Ubuntu の VERSION が 2 であることを確認します。
   WSLg が見つからないときは、「wsl --update」を実行してください。
   Windows との相互運用と、Windows 側のコマンド検索パスが必要です。

2. インストールする
   ZIP の「すべて展開」を選び、展開されたフォルダの Install-WSL.cmd を開きます。
   既定の環境が対象の Ubuntu なら Enter。複数ある場合は表示された名前を入力します。
   Ubuntu 側で不足しているパッケージを入れるときは Ubuntu のパスワードを入力し、
   追加されるものを確認して進めます。パスワードは入力中も表示されません。
   Ubuntu・GitHub・PyPI への通信が必要です。初回は数百 MB のダウンロードがあります。
   Ubuntu からは展開先で bash install.sh を実行しても導入できます。sudo で起動しないでください。

3. 開く
   Windows のデスクトップかスタートメニューの「DayShirube (WSL)」を開きます。
   初回は準備に少し時間がかかります。既存の WSL 版のタスクはそのまま参照します。
   WSL 版を新しく使う場合は、本体 v1.12.0 を取得し、初回起動時に ~/DayShirube を作ります。
   通常の初期設定で、Ubuntu 側の AI 用の連携設定やスキルも登録されます。
   Windows 単体版のデータやログインは別です。自動で移行・同期されません。

既存データと再インストール
   ~/.config/bridge/home が指す作業フォルダと、その tools リンク先の本体を優先します。
   古いリンクやポート 8765 の競合があるときは上書きせず停止します。
   同じ Ubuntu で再実行すると、窓のアプリを入れ直します。既存の本体は更新しません。
   別の Ubuntu に切り替える場合は既存の同名ショートカットを先に別名で保管してください。

終了・取り外し
   Ctrl+W で窓を閉じます。ブラウザと共用する WSL 側のサーバーは動き続けます。
   専用の窓を使わなくなったら、デスクトップとスタートメニューの DayShirube (WSL)
   のショートカットを削除してください。作業フォルダや既存の Bridge は残ります。
   ~/.local/share/dayshirube-wsl/cores は作業フォルダが参照する本体です。削除しないでください。
   起動時のログは ~/.local/share/dayshirube-wsl/logs/desktop.log にあります。

English
   Extract all files, open Install-WSL.cmd and choose your Ubuntu 24.04 distribution.
   Use WSL 2 and WSLg on Windows 11 x64. The installer needs Internet access.
   Review apt changes before confirming. Open DayShirube (WSL) from your desktop.
   Setup reuses your WSL workspace and its linked core, or installs core v1.12.0
   and initializes ~/DayShirube on first launch. Windows-native data stays separate.
   Close with Ctrl+W. The shared Ubuntu server stays running. Remove the WSL shortcuts
   to stop using this window. Keep the workspace and its linked core.
