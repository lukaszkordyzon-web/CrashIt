"""CrashIt on Streamlit.

The whole application runs in the browser (physics, solver in Web Workers, 2D/3D views); Streamlit only serves it.
crashit.html is the single-file build of apps/web (regenerate with `pnpm build:single`).
"""

from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

st.set_page_config(page_title="CrashIt — rekonstrukcja wypadków", page_icon="🚗", layout="wide", initial_sidebar_state="collapsed")

# use the whole page for the app
st.markdown(
    """
    <style>
      .block-container { padding: 0.5rem 0.75rem 0 0.75rem; max-width: 100%; }
      header[data-testid="stHeader"] { display: none; }
      iframe { border-radius: 8px; }
    </style>
    """,
    unsafe_allow_html=True,
)

HTML = Path(__file__).with_name("crashit.html")


@st.cache_data
def app_html() -> str:
    return HTML.read_text(encoding="utf-8")


height = st.sidebar.slider("Wysokość okna aplikacji [px]", 600, 1600, 900, 50)
components.html(app_html(), height=height, scrolling=True)
