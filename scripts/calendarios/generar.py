"""Genera src/lib/mercado/calendarios.json a partir de exchange_calendars.

Uso:  pip install exchange_calendars && python scripts/calendarios/generar.py

Hay que repetirlo una vez al año (el panel de administración avisa 60 días antes de que caduque).
El fichero guarda el horario habitual de cada bolsa en hora local, sus festivos y las sesiones especiales.
"""
import json
import warnings
from datetime import date
from pathlib import Path

import exchange_calendars as ec
import pandas as pd

warnings.filterwarnings("ignore")
INICIO = pd.Timestamp("2026-06-01")
FIN = pd.Timestamp("2028-12-31")

# Bolsas cuyo calendario recoge medias sesiones (o que no las tienen): el límite de una orden es el cierre.
# En las demás no hemos podido confirmarlo, así que el límite es la apertura.
MEDIAS_SESIONES_FIABLES = """
XNYS XTSE XLON XDUB XETR XFRA XPAR XAMS XBRU XLIS XMIL XMAD XSWX XSTO XOSL XWBO XTKS XHKG XASX XNZE
XSES XKLS XIST XTAE XKRX XTAI XSHG XBUE XSGO
""".split()
SOLO_APERTURA = """
XCSE XHEL XICE ASEX XWAR XPRA XBUD XBSE XTAL XRIS XLIT XMEX BVMF XBOM XIDX XBKK XPHS XSAU XJSE
""".split()

bolsas = {}
for codigo in sorted(MEDIAS_SESIONES_FIABLES + SOLO_APERTURA):
    fabrica = ec.calendar_utils.global_calendar_dispatcher._calendar_factories[codigo]
    tope = fabrica.bound_max()
    fin = min(FIN, tope) if tope is not None else FIN
    cal = ec.get_calendar(codigo, start=INICIO, end=fin)
    abre = cal.schedule.open.dt.tz_convert(cal.tz).dt.strftime("%H:%M")
    cierra = cal.schedule.close.dt.tz_convert(cal.tz).dt.strftime("%H:%M")
    normal = (abre.mode()[0], cierra.mode()[0])
    sesiones = {d.strftime("%Y-%m-%d"): (abre[d], cierra[d]) for d in cal.schedule.index}
    dias = sorted({d.isoweekday() for d in cal.schedule.index})
    festivos = [
        d.strftime("%Y-%m-%d")
        for d in pd.date_range(INICIO, fin)
        if d.isoweekday() in dias and d.strftime("%Y-%m-%d") not in sesiones
    ]
    bolsas[codigo] = {
        "zona": str(cal.tz),
        "abre": normal[0],
        "cierra": normal[1],
        "dias": dias,
        "limite": "cierre" if codigo in MEDIAS_SESIONES_FIABLES else "apertura",
        "desde": INICIO.strftime("%Y-%m-%d"),
        "hasta": fin.strftime("%Y-%m-%d"),
        "festivos": festivos,
        "especiales": {d: list(h) for d, h in sesiones.items() if h != normal},
    }

destino = Path(__file__).resolve().parents[2] / "src/lib/mercado/calendarios.json"
salida = {"fuente": f"exchange_calendars {ec.__version__}", "generado": date.today().isoformat(), "bolsas": bolsas}
texto = json.dumps(salida, ensure_ascii=False, indent=1)
destino.write_text(texto + "\n", encoding="utf-8")
print(f"{len(bolsas)} bolsas, {len(texto) // 1024} KB -> {destino}")
