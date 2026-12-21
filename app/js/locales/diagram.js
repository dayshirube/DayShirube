// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "構成図": ["Architecture diagram", "架构图", "架構圖", "구성도", "Sơ đồ kiến trúc", "Diagrama de arquitectura", "Diagrama de arquitetura", "Architekturdiagramm", "Schéma d’architecture"],
  "図の配置": ["Diagram layout", "图表布局", "圖表配置", "다이어그램 배치", "Bố cục sơ đồ", "Diseño del diagrama", "Layout do diagrama", "Diagrammlayout", "Disposition du schéma"],
  "自動配置": ["Automatic", "自动布局", "自動配置", "자동 배치", "Tự động", "Automático", "Automático", "Automatisch", "Automatique"],
  "フロー": ["Flow", "流程", "流程", "흐름", "Luồng", "Flujo", "Fluxo", "Ablauf", "Flux"],
  "レイヤー": ["Layers", "分层", "分層", "계층", "Theo lớp", "Capas", "Camadas", "Ebenen", "Couches"],
  "ハブ型": ["Hub", "中心辐射", "中心輻射", "허브", "Trung tâm", "Radial", "Radial", "Radial", "Radial"],
  "ネットワーク型": ["Network", "网络", "網路", "네트워크", "Mạng", "Red", "Rede", "Netzwerk", "Réseau"],
  "立体型": ["Isometric", "等轴测图", "等角圖", "등각 투영", "Đẳng trục", "Isométrico", "Isométrico", "Isometrisch", "Isométrique"],
  "スイムレーン型": ["Swimlanes", "泳道", "泳道", "스윔레인", "Làn bơi", "Carriles", "Raias", "Schwimmbahnen", "Couloirs"],
  "自由配置": ["Free layout", "自由布局", "自由配置", "자유 배치", "Tự do", "Libre", "Livre", "Frei", "Libre"],
  "配置が重なっています": ["Positions overlap", "位置重叠", "位置重疊", "위치가 겹칩니다", "Vị trí chồng lên nhau", "Posiciones superpuestas", "Posições sobrepostas", "Positionen überlappen sich", "Les positions se chevauchent"],
  "シナリオ": ["Scenario", "场景", "情境", "시나리오", "Kịch bản", "Escenario", "Cenário", "Szenario", "Scénario"],
  "フロントエンド": ["Frontend", "前端", "前端", "프런트엔드", "Giao diện", "Interfaz", "Interface", "Frontend", "Interface"],
  "バックエンド": ["Backend", "后端", "後端", "백엔드", "Máy chủ", "Servidor", "Servidor", "Backend", "Serveur"],
  "データストア": ["Data store", "数据存储", "資料存放區", "데이터 저장소", "Kho dữ liệu", "Almacén de datos", "Armazenamento", "Datenspeicher", "Stockage"],
  "通知サービス": ["Notifications", "通知服务", "通知服務", "알림 서비스", "Thông báo", "Notificaciones", "Notificações", "Benachrichtigungen", "Notifications"],
  "決済サービス": ["Payment service", "支付服务", "付款服務", "결제 서비스", "Thanh toán", "Servicio de pago", "Pagamento", "Zahlungsdienst", "Paiement"],
  "全体表示": ["Fit diagram", "显示全图", "顯示全圖", "전체 보기", "Toàn cảnh", "Ver todo", "Ver tudo", "Einpassen", "Vue d’ensemble"],
  "{line}行目　{detail}": ["Line {line} · {detail}", "第 {line} 行 · {detail}", "第 {line} 行 · {detail}", "{line}행 · {detail}", "Dòng {line} · {detail}", "Línea {line} · {detail}", "Linha {line} · {detail}", "Zeile {line} · {detail}", "Ligne {line} · {detail}"],
  "{line}行目　未登録のアイコン @{icon}": ["Line {line} · Unknown icon @{icon}", "第 {line} 行 · 未知图标 @{icon}", "第 {line} 行 · 未知圖示 @{icon}", "{line}행 · 알 수 없는 아이콘 @{icon}", "Dòng {line} · Biểu tượng không rõ @{icon}", "Línea {line} · Icono desconocido @{icon}", "Linha {line} · Ícone desconhecido @{icon}", "Zeile {line} · Unbekanntes Symbol @{icon}", "Ligne {line} · Icône inconnue @{icon}"],
  "指定が重複しています": ["Duplicate definition", "重复定义", "重複定義", "중복 정의", "Định nghĩa trùng", "Definición duplicada", "Definição duplicada", "Doppelte Definition", "Définition en double"],
  "未定義の部品": ["Undefined node", "未定义的节点", "未定義的節點", "정의되지 않은 노드", "Nút chưa định nghĩa", "Nodo no definido", "Nó não definido", "Unbekannter Knoten", "Nœud non défini"],
  "手順がありません": ["No steps", "缺少步骤", "缺少步驟", "단계 없음", "Thiếu bước", "Sin pasos", "Sem etapas", "Keine Schritte", "Aucune étape"],
  "32,000文字以内にしてください": ["Limit of 32,000 characters", "最多 32,000 个字符", "最多 32,000 個字元", "최대 32,000자", "Tối đa 32.000 ký tự", "Máximo 32.000 caracteres", "Máximo de 32.000 caracteres", "Maximal 32.000 Zeichen", "32 000 caractères maximum"],
  "部品は40個までです": ["Up to 40 nodes", "最多 40 个节点", "最多 40 個節點", "최대 40개 노드", "Tối đa 40 nút", "Máximo 40 nodos", "Até 40 nós", "Maximal 40 Knoten", "40 nœuds maximum"],
  "scene の手順だけを半角空白2つで字下げします": ["Indent only scene steps with two spaces", "仅给 scene 步骤缩进两个空格", "僅為 scene 步驟縮排兩個空格", "scene 단계만 두 칸 들여쓰세요", "Chỉ lùi đầu dòng scene hai dấu cách", "Usa dos espacios solo en pasos de scene", "Use dois espaços só nas etapas de scene", "Nur scene-Schritte um zwei Leerzeichen einrücken", "Indentez uniquement les étapes de scene de deux espaces"],
  "部品または接続を確認してください。例　web -> api": ["Check nodes and links (web -> api)", "检查节点和连接（web -> api）", "檢查節點與連結（web -> api）", "노드와 연결 확인 (web -> api)", "Kiểm tra nút và liên kết (web -> api)", "Revisa nodos y enlaces (web -> api)", "Confira nós e conexões (web -> api)", "Knoten und Verbindungen prüfen (web -> api)", "Vérifiez les nœuds et liens (web -> api)"],
  "部品を1つ以上書きます": ["Add at least one node", "至少添加一个节点", "至少新增一個節點", "노드를 하나 이상 추가하세요", "Thêm ít nhất một nút", "Añade al menos un nodo", "Adicione pelo menos um nó", "Mindestens einen Knoten hinzufügen", "Ajoutez au moins un nœud"],
  "予約語は ID に使えません": ["Reserved ID", "保留 ID", "保留 ID", "예약된 ID", "ID dành riêng", "ID reservado", "ID reservado", "Reservierte ID", "ID réservé"],
  "1手順に矢印を1つだけ書きます": ["One arrow per step", "每步一个箭头", "每步一個箭頭", "단계마다 화살표 하나", "Mỗi bước một mũi tên", "Una flecha por paso", "Uma seta por etapa", "Ein Pfeil pro Schritt", "Une flèche par étape"],
  "自分自身への接続は未対応です": ["Self-links are unsupported", "不支持自连接", "不支援自我連結", "자기 연결 미지원", "Không hỗ trợ tự nối", "No se admiten enlaces al mismo nodo", "Sem conexão ao próprio nó", "Keine Selbstverbindungen", "Pas de lien vers soi-même"],
  "図の種類と部品の書き方を確認してください": ["Check node syntax for this diagram type", "请检查此图的节点语法", "請檢查此圖的節點語法", "다이어그램의 노드 문법을 확인하세요", "Kiểm tra cú pháp nút của sơ đồ", "Revisa la sintaxis de los nodos", "Confira a sintaxe dos nós", "Knotensyntax für diesen Diagrammtyp prüfen", "Vérifiez la syntaxe des nœuds"],
  "手順の説明は scene 内に書きます": ["Write step details inside scene", "在 scene 中写步骤说明", "在 scene 中寫步驟說明", "scene 안에 단계 설명을 쓰세요", "Mô tả bước trong scene", "Describe los pasos dentro de scene", "Descreva as etapas em scene", "Schritte in scene beschreiben", "Décrivez les étapes dans scene"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
