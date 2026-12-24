// @ts-check
import { defineConfig, passthroughImageService } from "astro/config";
import starlight from "@astrojs/starlight";

// GitHub Pages serves the site from /Control-Rod/ until a custom domain is set.
// With a custom domain, build with SITE_BASE=/ and SITE_URL=https://<domain>.
const base = process.env.SITE_BASE ?? "/Control-Rod/";
const site = process.env.SITE_URL ?? "https://flyfission.github.io";

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  image: { service: passthroughImageService() },
  integrations: [
    starlight({
      disable404Route: true,
      title: "Control Rod",
      description: "A free app for Mac, Ubuntu and Windows that seats your coding agents at one table, so no agent grades its own work.",
      logo: { src: "./src/assets/mark.svg", alt: "" },
      favicon: "/shared/favicon.svg",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/FlyFission/Control-Rod" }],
      editLink: { baseUrl: "https://github.com/FlyFission/Control-Rod/edit/main/site/" },
      customCss: ["./src/styles/fonts.css", "./src/styles/docs.css"],
      components: {
        ThemeSelect: "./src/components/NoThemeSelect.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
      },
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "Download", link: "/download/", attrs: { class: "sb-download" } },
            { label: "Install on a Mac", slug: "docs/install" },
            { label: "Install on Ubuntu", slug: "docs/install-ubuntu" },
            { label: "Install on Windows", slug: "docs/install-windows" },
            { label: "Your first card", slug: "docs/first-card" },
            { label: "Updating", slug: "docs/updating" },
          ],
        },
        {
          label: "How it works",
          items: [
            { label: "The council of agents", slug: "docs/council" },
            { label: "Check-in points", slug: "docs/check-ins" },
            { label: "SCRAM and stopping work", slug: "docs/scram" },
          ],
        },
        {
          label: "Help",
          items: [
            { label: "Common questions", slug: "docs/faq" },
            { label: "Going deeper", slug: "docs/deeper" },
          ],
        },
      ],
    }),
  ],
});
