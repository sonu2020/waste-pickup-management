export default {
  plugins: {
    "postcss-import": {},
    "postcss-preset-env": {
      stage: 3,
      features: {
        "nesting-rules": true,
        "custom-media-queries": true,
        "custom-selectors": false,
        "logical-properties-and-values": true,
      },
      preserve: false,
    },
    autoprefixer: {},
  },
};
