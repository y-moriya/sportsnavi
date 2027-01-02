# sportsnavi (阪神タイガース ニュース通知バッチ)

スポーツナビ（Yahoo! JAPAN）の阪神タイガースニュースを定期巡回し、除外と重複判定を経て Discord に自動通知するバッチスクリプトです。

---

## ✏️ NGキーワードなどの追加

[`rules/`](./rules) のファイルに1行足して保存します。ビルドは不要で、次の定期実行（2分以内）から効きます。

| ファイル | 効果 | 一致のしかた |
| :--- | :--- | :--- |
| [`ng-keyword.txt`](./rules/ng-keyword.txt) | 記事のタイトルか本文に含むと通知しない | 部分一致 |
| [`ng-title.txt`](./rules/ng-title.txt) | 一覧のタイトルに含むと通知しない | 部分一致 |
| [`ng-credit.txt`](./rules/ng-credit.txt) | その配信元の記事を通知しない | 完全一致 |
| [`require-title.txt`](./rules/require-title.txt) | 一覧のタイトルにどれか1つを含む記事だけを対象にする | 部分一致 |

- `#` で始まる行と空行は無視します。
- 全角と半角、大文字と小文字は区別します。両方を除外するには `SNS` と `ＳＮＳ` のように2行書きます。
- どのキーワードで除外したかは、`cron.log` の `Ignored news item due to keywords` の `keyword` で分かります。

番組や SNS の発言を書き起こしただけの「こたつ記事」の判定パターンは、正規表現で [`src/kotatsu-patterns.ts`](./src/kotatsu-patterns.ts) に書きます。こちらは変更後に `pnpm run build` が必要です。

---

## 🌟 特徴

- **国内IPでの安定巡回**: 常時稼働マシン（Raspberry Pi、自宅サーバー、国内VPS等）の cron から直接実行することで、Yahoo! の地域制限（海外IPの403ブロック）を回避。
- **インプロセス高精度重複判定**: タイトル・キーワードの除外に加え、Gemini Embedding とローカル SQLite（`data/vectors.db`）による高速類似記事スキップ。外部クラウドDBの利用枠や障害影響を受けずに自己完結。
- **安全な多重起動防止**: ファイルロック（`data/process.lock`）により、前回のジョブ実行中（ベクター反映待ちなど）の重複実行を自動回避。
- **ローカル既読管理**: `data/vectors.db` に既読URLを自動記録（48時間以上前の古い履歴は自動クリーンアップ）。
- **自動ログローテーション**: 実行時に `cron.log` のサイズを監視し、5MB超過時に `copytruncate` 方式で自動ローテーション（デフォルト最大3世代保持）。長期運用時のファイル肥大化を自動防止。
- **Discord チャンク分割送信**: 2,000文字を超える長文記事も複数メッセージに自動分割して完全投稿。

---

## 📋 必要要件

- **Node.js**: v20.12 以上
- **パッケージマネージャー**: `pnpm` (推奨) または `npm`
- **ネットワーク**: 日本国内のIPアドレス（Yahoo! JAPAN へのアクセスが許可されている環境）

---

## 🚀 セットアップ手順（別マシンでの導入手順）

### 1. リポジトリのクローン

常時稼働マシンにログインし、リポジトリをクローンします。

```bash
git clone https://github.com/y-moriya/sportsnavi.git
cd sportsnavi
```

### 2. 依存パッケージのインストール

```bash
# pnpm を使用する場合
pnpm install

# npm を使用する場合
npm install
```

### 3. 環境変数ファイル（`.env`）の作成

`.env.example` をコピーして `.env` を作成し、通知先の Discord Webhook URL などを設定します。

```bash
cp .env.example .env
nano .env  # または vim .env
```

#### `.env` 設定項目

```ini
# Discord Webhook URL (必須)
WEBHOOK_URL="https://discord.com/api/webhooks/xxxx/yyyy"

# Gemini API Key (推奨: ローカルSQLiteによるインプロセス重複判定に使用)
GEMINI_API_KEY="AIzaSy..."

# Discord 送信間隔 (ミリ秒, レートリミット保護, デフォルト: 1000 = 1秒)
NOTIFY_INTERVAL_MS=1000

# Axiom ログ送信 (任意, 設定した場合のみログを Axiom へ転送)
# AXIOM_TOKEN="xaat-..."
# AXIOM_DATASET="personal-apps"

# ログローテーション (任意)
# MAX_LOG_SIZE_BYTES=5242880  # 1世代あたりの最大ファイルサイズ (デフォルト: 5MB)
# MAX_LOG_FILES=3            # 保持世代数 (デフォルト: 3世代)
```

### 4. ビルドと手動実行確認

TypeScript をビルドし、一度手動でスクリプトを実行して動作確認を行います。

```bash
# ビルド
pnpm run build

# 手動実行（本番モード）
pnpm run:prod
# または
node dist/index.js
```

ログが出力され、新着記事があれば Discord に通知されることを確認します。

---

## ⏰ Cron 定期実行の設定

2分おきに自動巡回するよう、マシンの `crontab` に登録します。

### 1. Node.js のフルパスを確認

cron 環境では環境変数 `PATH` が限定されるため、`node` コマンドの絶対パスを確認します。

```bash
which node
# 例: /usr/bin/node または /home/user/.local/share/mise/installs/node/...
```

### 2. crontab の編集

```bash
crontab -e
```

以下の設定行を末尾に追加します（パスはご自身の環境に合わせて置き換えてください）。

```cron
# 2分おきに実行
*/2 * * * * cd /path/to/sportsnavi && /path/to/node dist/index.js >> /path/to/sportsnavi/cron.log 2>&1
```

#### 設定例（Raspberry Pi / Linux標準ユーザー `pi` の場合）:
```cron
*/2 * * * * cd /home/pi/sportsnavi && /usr/bin/node dist/index.js >> /home/pi/sportsnavi/cron.log 2>&1
```

> **Tip**: 前回のジョブが実行中の場合でも、ファイルロックによって次回の二重起動は自動的に安全にスキップされます。

#### ログローテーションについて
- **自動ローテーション**: スクリプト実行時に `cron.log` のサイズを監視し、5MBを超えると `cron.log.1` 〜 `cron.log.3` へ自動ローテーション（`copytruncate` 方式）されます。追加設定は不要です。
- **OS標準の logrotate を使用する場合**: システムの `/etc/logrotate.d/` 等で管理したい場合は、リポジトリに含まれる [`sportsnavi.logrotate`](./sportsnavi.logrotate) を参考にして設定してください。

---

## 🛠️ コマンド一覧

| コマンド | 説明 |
| :--- | :--- |
| `pnpm start` | TypeScriptファイルを直接実行（開発・テスト用） |
| `pnpm run build` | TypeScript を `dist/` にコンパイル |
| `pnpm run:prod` | コンパイル済みの `dist/index.js` を実行（本番推奨） |
| `pnpm test` | 単体テストを実行（vitest） |
| `pnpm run typecheck` | TypeScript の型チェックを実行 |

---

## 📁 データファイルの構成

実行時に `data/` ディレクトリが自動作成されます（`.gitignore` 済み）。

- `data/vectors.db`: 既読記事の URL（48時間保持）と、重複判定に使う記事のベクトル（7日間保持）。
- `data/process.lock`: ジョブ実行中のロックファイル（ジョブ終了時に自動削除）。

---

## 🧭 コードの構成

`src/batch.ts` の `runBatch` が全体の流れ、`src/notifier.ts` の `processArticle` が1記事ごとの判定の順番です。除外の条件を増やすときは `processArticle` に足します。

| ファイル | 役割 |
| :--- | :--- |
| `rules.ts` | `rules/*.txt` の読み込みと、タイトル・配信元・キーワードの判定 |
| `kotatsu-filter.ts`, `kotatsu-patterns.ts` | こたつ記事の判定と、そのパターン |
| `deduplicator.ts`, `vector-storage.ts` | 似た記事の判定と、SQLite への保存 |
| `scraper.ts`, `parser.ts` | ページの取得と、HTML の解析 |
| `gemini.ts`, `discord.ts`, `http.ts` | 外部 API の呼び出しと、再試行 |
| `config.ts` | 環境変数の読み込み |
