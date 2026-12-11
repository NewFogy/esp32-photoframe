import "vuetify/styles";
import { h } from "vue";
import { createVuetify } from "vuetify";
import { VSvgIcon } from "vuetify/components/VIcon";
import { aliases } from "vuetify/iconsets/mdi-svg";
import { icons } from "./icons";

// The `mdi` icon set resolves the `mdi-*` names used in the templates to
// the SVG paths bundled in icons.js. Vuetify's own `$` aliases ($expand,
// $close and friends) carry their path and use its built-in `svg` set.
function MdiIcon(props) {
  const path = icons[props.icon];
  if (!path) {
    if (import.meta.env.DEV) {
      console.warn(`Icon "${props.icon}" is not listed in src/plugins/icons.js`);
    }
    return null;
  }
  return h(VSvgIcon, { icon: path, tag: props.tag });
}
MdiIcon.props = { icon: String, tag: String };

export default createVuetify({
  icons: {
    defaultSet: "mdi",
    aliases,
    sets: { mdi: { component: MdiIcon } },
  },
  theme: {
    defaultTheme: "light",
    themes: {
      light: {
        colors: {
          // Colours that carry text (buttons, links, badges) are dark enough for it:
          // (purple: white on it is 6.3:1, and it on the light background 5.8:1;
          // the minimum is 4.5:1)
          primary: "#7549b0",
          secondary: "#424242",
          accent: "#9575cd",
          error: "#982f2f",
          info: "#2f6398",
          // Yellow, like the warning bar on the frame's own screen. As a fill it takes
          // dark text (Vuetify picks it); as text it is too pale, see styles/theme.css
          success: "#f5c400",
          warning: "#85692a",
        },
      },
    },
  },
  defaults: {
    VBtn: {
      variant: "flat",
    },
    VCard: {
      elevation: 2,
    },
  },
});
