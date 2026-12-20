window.BKForm =
{
 "forms": [
  {
   "id": "aoiro-general-r05-rev2026-09",
   "name": "青色申告決算書（一般用）令和五年分以降用・2026年9月変更",
   "from_year": 2023,
   "checked_years": [2025],
   "pl": [
    {"no": "①", "label": "売上（収入）金額", "side": "revenue", "accounts": ["売上高", "雑収入", "為替差益"]},
    {"no": "②", "label": "期首商品（製品）棚卸高", "side": "cost", "accounts": []},
    {"no": "③", "label": "仕入金額（製品製造原価）", "side": "cost", "accounts": ["仕入高"]},
    {"no": "⑤", "label": "期末商品（製品）棚卸高", "side": "stock", "accounts": []},
    {"no": "⑧", "label": "租税公課", "side": "expense", "accounts": ["租税公課"]},
    {"no": "⑨", "label": "荷造運賃", "side": "expense", "accounts": ["荷造運賃"]},
    {"no": "⑩", "label": "水道光熱費", "side": "expense", "accounts": ["水道光熱費"]},
    {"no": "⑪", "label": "旅費交通費", "side": "expense", "accounts": ["旅費交通費"]},
    {"no": "⑫", "label": "通信費", "side": "expense", "accounts": ["通信費"]},
    {"no": "⑬", "label": "広告宣伝費", "side": "expense", "accounts": ["広告宣伝費"]},
    {"no": "⑭", "label": "接待交際費", "side": "expense", "accounts": ["接待交際費"]},
    {"no": "⑮", "label": "損害保険料", "side": "expense", "accounts": ["損害保険料"]},
    {"no": "⑯", "label": "修繕費", "side": "expense", "accounts": ["修繕費"]},
    {"no": "⑰", "label": "消耗品費", "side": "expense", "accounts": ["消耗品費"]},
    {"no": "⑱", "label": "減価償却費", "side": "expense", "accounts": ["減価償却費", "開業費償却"]},
    {"no": "⑲", "label": "福利厚生費", "side": "expense", "accounts": ["福利厚生費"]},
    {"no": "⑳", "label": "給料賃金", "side": "expense", "accounts": ["給料賃金"]},
    {"no": "㉑", "label": "外注工賃", "side": "expense", "accounts": ["外注工賃"]},
    {"no": "㉒", "label": "利子割引料", "side": "expense", "accounts": ["利子割引料"]},
    {"no": "㉓", "label": "地代家賃", "side": "expense", "accounts": ["地代家賃"]},
    {"no": "㉔", "label": "貸倒金", "side": "expense", "accounts": ["貸倒金"]},
    {"no": "㉛", "label": "雑費", "side": "expense", "accounts": ["雑費"]}
   ],
   "custom": {"nos": ["㉕", "㉖", "㉗", "㉘", "㉙", "㉚"],
              "accounts": ["支払手数料", "新聞図書費", "研修費", "為替差損", "固定資産除却損"]},
   "misc_income": ["雑収入", "為替差益"],
   "depreciation_rows": 7,
   "deductions": [
    {"from_year": 2023, "options": [
     {"amount": 650000, "condition": "複式簿記と貸借対照表があり、期限内に e-Tax で提出する（または優良な電子帳簿を届け出て保存する）"},
     {"amount": 550000, "condition": "複式簿記と貸借対照表があり、期限内に書面で提出する"},
     {"amount": 100000, "condition": "上の条件に当てはまらない"}]},
    {"from_year": 2027, "options": [
     {"amount": 750000, "condition": "65万円の条件に加えて、優良な電子帳簿の保存か、請求書データ等との自動連携がある（届出が必要）"},
     {"amount": 650000, "condition": "複式簿記と貸借対照表があり、期限内に e-Tax で提出する"},
     {"amount": 100000, "condition": "上の条件に当てはまらない（簡易な記帳は前々年の収入による制限あり）"}]}
   ],
   "bs": {
    "assets": [
     {"label": "現金", "accounts": ["現金"]},
     {"label": "当座預金", "accounts": []},
     {"label": "定期預金", "accounts": []},
     {"label": "その他の預金", "accounts": ["普通預金"]},
     {"label": "受取手形", "accounts": []},
     {"label": "売掛金", "accounts": ["売掛金"]},
     {"label": "有価証券", "accounts": []},
     {"label": "棚卸資産", "accounts": []},
     {"label": "前払金", "accounts": ["前払金"]},
     {"label": "貸付金", "accounts": []},
     {"label": "建物", "accounts": []},
     {"label": "建物附属設備", "accounts": []},
     {"label": "機械装置", "accounts": []},
     {"label": "車両運搬具", "accounts": []},
     {"label": "工具 器具 備品", "accounts": ["工具器具備品"]},
     {"label": "土地", "accounts": []}
    ],
    "asset_blanks": {"slots": 7, "accounts": ["Stripe残高", "Stripe係争金", "開業費"]},
    "liabilities": [
     {"label": "支払手形", "accounts": []},
     {"label": "買掛金", "accounts": ["買掛金"]},
     {"label": "借入金", "accounts": ["借入金"]},
     {"label": "未払金", "accounts": ["未払金"]},
     {"label": "前受金", "accounts": ["前受金"]},
     {"label": "預り金", "accounts": ["預り金"]}
    ],
    "liability_blanks": {"slots": 7, "accounts": []},
    "owner": {"draw": "事業主貸", "loan": "事業主借", "capital": "元入金"}
   }
  }
 ]
}
