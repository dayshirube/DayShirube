"""Exact currency amounts for receipts and yen-denominated journal entries."""
import re
from datetime import date
from decimal import Decimal, ROUND_HALF_UP, localcontext


def number(value, label):
    if not isinstance(value, str) or not re.fullmatch(r"-?[0-9]{1,15}(?:\.[0-9]{1,10})?", value):
        raise ValueError(f"{label}は整数部15桁・小数部10桁以内の文字列で指定してください")
    return Decimal(value)


# Minor-unit precision for transaction totals. Unit prices and rates keep
# their decimal precision independently of the settlement currency.
DIGITS = {code: places for places, codes in {
    0: "CLP DJF GNF ISK KMF KRW PYG RWF UGX VND VUV XAF XOF XPF",
    2: ("AED ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BWP BYN BZD "
        "CAD CHF CNH CNY COP CRC CUP CVE CZK DKK DOP DZD EGP ETB EUR FJD FKP GBP GEL "
        "GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR JMD KES KGS KHR KYD KZT LAK "
        "LKR MAD MDL MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR "
        "NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SEK SGD SHP SLE SOS "
        "SRD STN SVC SZL THB TOP TRY TTD TWD TZS UAH USD UYU UZS WST XCD ZAR ZMW"),
    3: "BHD IQD JOD KWD LYD OMR TND"
}.items() for code in codes.split()}


def total(code, original):
    value = number(original, "外貨額")
    if code not in DIGITS:
        raise ValueError("未対応の通貨です")
    if -value.as_tuple().exponent > DIGITS[code]:
        raise ValueError(f"{code}の取引総額は小数{DIGITS[code]}桁までです")
    return value


def resolve(fx, amount=None, default_date=None):
    """Return a fresh immutable-by-convention quote and an integer yen amount, or None."""
    if not isinstance(fx, dict) or set(fx) - {"currency", "original", "basis", "rate", "rate_date", "unit_price", "quantity"}:
        raise ValueError("fx の項目を確認してください")
    code = fx.get("currency")
    if not isinstance(code, str) or not re.fullmatch("[a-zA-Z]{3}", code) or code.upper() == "JPY":
        raise ValueError("外貨の通貨コードを英字3文字で指定してください")
    value = total(code.upper(), fx.get("original"))
    normalized = {"currency": code.upper(), "original": fx["original"]}
    if "unit_price" in fx or "quantity" in fx:
        price, qty = number(fx.get("unit_price"),"単価"), number(fx.get("quantity"),"数量")
        with localcontext() as ctx:
            ctx.prec = 55
            if price <= 0 or qty <= 0 or (price*qty).quantize(Decimal(1).scaleb(-DIGITS[code.upper()]), rounding=ROUND_HALF_UP) != value:
                raise ValueError("単価・数量と外貨総額を確認してください")
        normalized.update(unit_price=fx["unit_price"],quantity=fx["quantity"])
    if amount is None and "rate" not in fx and "basis" not in fx and "rate_date" not in fx:
        return normalized, None
    if not isinstance(fx.get("basis"), str) or not fx["basis"].strip():
        raise ValueError("換算根拠（カード明細、レートの出所と日付など）を指定してください")
    normalized["basis"] = fx["basis"].strip()
    day = fx.get("rate_date", default_date)
    if day is not None:
        if not isinstance(day,str) or date.fromisoformat(day).isoformat()!=day:
            raise ValueError("換算日をYYYY-MM-DDで指定してください")
        normalized["rate_date"] = day
    if amount is not None and type(amount) is not int:
        raise ValueError("円額は整数で指定してください")
    if "rate" in fx:
        rate = number(fx["rate"], "1通貨あたりの円レート")
        if rate <= 0:
            raise ValueError("レートは正の値が必要です")
        normalized["rate"] = fx["rate"]
        with localcontext() as ctx:
            ctx.prec = 55
            yen = int((value * rate).to_integral_value(rounding=ROUND_HALF_UP))
        if amount is not None and amount != yen:
            raise ValueError("指定円額とレートによる換算結果が一致しません")
        amount = yen
    if type(amount) is not int or abs(amount) > 9007199254740991 or value * amount < 0 or (value == 0 and amount != 0):
        raise ValueError("円額の桁数・符号を確認してください")
    return normalized, amount


def label(fx):
    if not fx:
        return ""
    parts = [fx["original"] + " " + fx["currency"]]
    if fx.get("rate_date"):
        parts.append(fx["rate_date"])
    if "rate" in fx:
        parts.append("1 " + fx["currency"] + " = " + fx["rate"] + "円")
    if "basis" in fx:
        parts.append(fx["basis"])
    return " ・ ".join(parts)


def receipt(code, original, jpy, rate, basis, day=None, rate_date=None):
    if jpy is not None and rate is not None:
        raise SystemExit("確定円額 --jpy と換算レート --rate はいずれか一方を指定してください")
    if jpy is not None and not re.fullmatch("-?[0-9]{1,16}", jpy):
        raise SystemExit("確定円額は整数で指定してください")
    fields = dict(currency=code, original=original, rate=rate, basis=basis, rate_date=rate_date)
    try:
        return resolve({k: v for k, v in fields.items() if v is not None}, int(jpy) if jpy is not None else None, day)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
