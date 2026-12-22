(function () {
  const { metro, patcher, plugin, storage: st, ui, utils } = vendetta;
  const { React, ReactNative: RN } = metro.common;
  const { Forms } = ui.components;
  const cfg = plugin.storage;
  const h = React.createElement;
  const unpatch = [];

  const DEFAULTS = { image: null, blur: 0, veil: 50, hideTyping: false, cleanLinks: true, fixEmbeds: false };
  const toast = (m) => { try { ui.toasts.showToast(m); } catch (e) {} };
  const warn = (m, e) => { try { plugin && vendetta.logger.error(m, e); } catch (_) {} };
  const attempt = (f) => { try { return f(); } catch (e) { return undefined; } };

  // ---------- Fond du chat ----------
  function withAlpha(color, alpha) {
    try { return metro.common.chroma(color || "#000000").alpha(alpha).hex(); }
    catch (e) { return "rgba(0,0,0," + alpha + ")"; }
  }

  function Background(props) {
    st.useProxy(cfg);
    if (!cfg.image) return props.children;
    return h(RN.ImageBackground, {
      style: { flex: 1, height: "100%" },
      source: { uri: cfg.image },
      resizeMode: "cover",
      blurRadius: cfg.blur
    }, props.children);
  }

  function renderPatch(args, ret) {
    if (!cfg.image || !ret) return;
    try {
      const list = utils.findInReactTree(ret, (x) => x && x.props && "HACK_fixModalInteraction" in x.props && x.props.style);
      if (list) {
        const flat = RN.StyleSheet.flatten(list.props.style) || {};
        list.props.style = Object.assign({}, flat, { backgroundColor: withAlpha(flat.backgroundColor, cfg.veil / 100) });
      }
    } catch (e) { warn("Fond : style non applique", e); }
    return h(Background, null, ret);
  }

  function patchBackground() {
    const mod = attempt(() => metro.findByDisplayName("MessagesConnected", false));
    if (mod && typeof mod.default === "function") return unpatch.push(patcher.after("default", mod, renderPatch));
    if (mod && mod.default && mod.default.render) return unpatch.push(patcher.after("render", mod.default, renderPatch));
    const alt = attempt(() => window.bunny.metro.findByFilePath("modules/messages/native/Messages.tsx", true));
    if (alt && alt.render) return unpatch.push(patcher.after("render", alt, renderPatch));
    toast("Fond : chat introuvable sur cette version de Discord");
  }

  const toUri = (p) => (/^(file|content):/.test(p) ? p : "file://" + p);

  async function pickImage() {
    const old = attempt(() => metro.findByProps("pickSingle", "isCancel"));
    const neu = attempt(() => metro.findByProps("pick", "saveDocuments"));
    try {
      let path;
      if (old) {
        const f = await old.pickSingle({ type: old.types.images, mode: "import", copyTo: "documentDirectory" });
        path = f.fileCopyUri;
      } else if (neu) {
        const f = (await neu.pick({ type: neu.types.images, allowVirtualFiles: true, mode: "import" }))[0];
        const ext = ((f.name || "").match(/\.\w+$/) || [".jpg"])[0];
        const copy = (await neu.keepLocalCopy({
          files: [{ fileName: "fond-" + Date.now() + ext, uri: f.uri }],
          destination: "documentDirectory"
        }))[0];
        if (copy.status === "success") path = copy.localUri;
      } else {
        return toast("Galerie indisponible : utilise un lien d'image");
      }
      if (!path) return toast("Impossible de copier l'image");
      cfg.image = toUri(path);
      toast("Fond enregistré, rouvre un salon");
    } catch (e) {
      if (/cancel/i.test(String((e && (e.code || e.message)) || e))) return;
      warn("Fond : selection echouee", e);
      toast("Échec : " + ((e && e.message) || e));
    }
  }

  function askUrl() {
    ui.alerts.showInputAlert({
      title: "Lien de l'image",
      placeholder: "https://…/image.jpg",
      confirmText: "Valider",
      cancelText: "Annuler",
      onConfirm: (v) => {
        v = String(v || "").trim();
        if (!/^https:\/\/\S+$/.test(v)) return toast("Il faut un lien en https://");
        cfg.image = v;
        toast("Fond enregistré, rouvre un salon");
      }
    });
  }

  // ---------- Messages ----------
  const TRACKERS = /^(utm_\w+|fbclid|gclid|igsh|igshid|si|mc_cid|mc_eid|ref_src|ref_url)$/i;

  function cleanUrl(url) {
    const q = url.indexOf("?");
    if (q < 0) return url;
    const hash = url.indexOf("#", q);
    const end = hash < 0 ? url.length : hash;
    const kept = url.slice(q + 1, end).split("&").filter((p) => p && !TRACKERS.test(p.split("=")[0]));
    return url.slice(0, q) + (kept.length ? "?" + kept.join("&") : "") + url.slice(end);
  }

  function embedUrl(url) {
    return url
      .replace(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/(\w+\/status\/)/i, "https://fxtwitter.com/$1")
      .replace(/^https?:\/\/(?:www\.)?reddit\.com\/(r\/\w+\/(?:comments|s)\/)/i, "https://rxddit.com/$1");
  }

  function rewrite(text) {
    if (typeof text !== "string" || text.includes("`")) return text;
    return text.replace(/https?:\/\/[^\s<>()\[\]|*]+/g, (u) => {
      if (cfg.cleanLinks) u = cleanUrl(u);
      if (cfg.fixEmbeds) u = embedUrl(u);
      return u;
    });
  }

  function patchMessages() {
    const M = attempt(() => metro.findByProps("sendMessage", "receiveMessage"));
    if (M) unpatch.push(patcher.before("sendMessage", M, (args) => {
      if (args[1] && args[1].content) args[1].content = rewrite(args[1].content);
    }));
    const T = attempt(() => metro.findByProps("startTyping", "stopTyping"));
    if (T) unpatch.push(patcher.instead("startTyping", T, function (args, orig) {
      if (!cfg.hideTyping) return orig.apply(this, args);
    }));
  }

  // ---------- Réglages ----------
  const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];

  function Settings() {
    st.useProxy(cfg);
    const row = (label, subLabel, onPress) => h(Forms.FormRow, { key: label, label, subLabel, onPress });
    const sw = (key, label, subLabel) => h(Forms.FormSwitchRow, {
      key, label, subLabel, value: !!cfg[key], onValueChange: (v) => { cfg[key] = v; }
    });
    return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 40 } },
      cfg.image ? h(RN.Image, {
        source: { uri: cfg.image }, blurRadius: cfg.blur, resizeMode: "cover",
        style: { height: 180, margin: 16, borderRadius: 16 }
      }) : null,
      row("Choisir une image", "Depuis le téléphone", pickImage),
      row("Utiliser un lien", "Coller l'adresse d'une image", askUrl),
      row("Flou : " + cfg.blur, "Appuie pour changer", () => { cfg.blur = next([0, 3, 6, 10, 15], cfg.blur); }),
      row("Assombrissement : " + cfg.veil + " %", "Plus haut = texte plus lisible", () => { cfg.veil = next([20, 35, 50, 65, 80], cfg.veil); }),
      cfg.image ? row("Retirer le fond", "Revenir au fond normal", () => { cfg.image = null; }) : null,
      sw("cleanLinks", "Nettoyer les liens", "Retire le pistage (utm, igsh, si…) des liens envoyés"),
      sw("fixEmbeds", "Réparer les aperçus", "X et Reddit passent par fxtwitter / rxddit (services tiers)"),
      sw("hideTyping", "Cacher « est en train d'écrire »", "Les autres ne voient plus que tu écris")
    );
  }

  return {
    onLoad() {
      for (const k in DEFAULTS) if (cfg[k] === undefined) cfg[k] = DEFAULTS[k];
      attempt(patchBackground);
      attempt(patchMessages);
    },
    onUnload() { while (unpatch.length) attempt(unpatch.pop()); },
    settings: Settings
  };
})()
