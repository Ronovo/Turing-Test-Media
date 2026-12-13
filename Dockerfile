FROM node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6 AS build
WORKDIR /app
COPY tools tools
COPY site site
COPY Compositions Compositions
ARG SITE_URL=
RUN SITE_URL=$SITE_URL node tools/build.mjs

FROM node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
WORKDIR /app
COPY tools/serve.mjs tools/serve.mjs
COPY --from=build /app/dist dist
EXPOSE 80
CMD ["node", "tools/serve.mjs"]
