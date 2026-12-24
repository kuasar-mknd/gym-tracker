# Multi-stage build for Gym Tracker
# 1. Base image for runtime dependencies
FROM dunglas/frankenphp:1-php8.5@sha256:b4d48156eddb8f24b56b27f19d046745d2b27c7a576f2d762c31d02937361e93 AS base

# Le plancher de PHP. Le digest fige l'image ; Dependabot le monte avec l'étiquette. Une image
# de base pas encore reconstruite donnerait une version déjà corrigée depuis :
# la construction s'arrête plutôt que de livrer un PHP sous ce plancher.
# 8.5.14 corrige les failles publiées avec elle, dont CVE-2026-151070, CVE-2026-151083 et CVE-2026-150185.
RUN php -r 'exit(version_compare(PHP_VERSION, "8.5.14", ">=") ? 0 : 1);' \
    || { echo "PHP $(php -r 'echo PHP_VERSION;') est sous le plancher 8.5.14." >&2; exit 1; }

# phpredis porte sa version : sans elle, l'installeur prend la 6.4.0, qui pose une
# question de plus, et ses réponses décalées activent phpser, absent de l'image.
RUN install-php-extensions \
    pcntl \
    pdo_mysql \
    redis-6.3.0 \
    bcmath \
    intl \
    zip \
    opcache \
    sockets

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    default-mysql-client \
    curl \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Le client MariaDB vérifie le certificat du serveur depuis 11.4 ; MySQL signe le sien.
RUN mkdir -p /etc/mysql/conf.d && printf '[client]\nskip-ssl-verify-server-cert\n' > /etc/mysql/conf.d/laravel.cnf


# 2. Builder stage for Frontend assets
# La ligne LTS active de Node, celle sous laquelle la CI construit et teste :
# l'image a tourne sur 25, qui n'etait pas LTS, quand la CI testait sur 24, et
# les actifs livres n'etaient pas ceux qui avaient ete testes.
# `LeMemeNodePartoutTest` tient la meme majeure ici, en CI et sur le poste.
FROM --platform=$BUILDPLATFORM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS frontend-builder
WORKDIR /app
COPY package*.json ./
# Meme commande que la CI (`npm ci` nu) : le lock qui a ete teste est celui
# qui est construit.
RUN npm ci

COPY vite.config.js ./
COPY resources/ ./resources/
# Les icônes de public/ entrent au precache avec l'empreinte de leur contenu :
# sans elles, le worker de l'image différerait de celui de la CI.
COPY public/*.ico public/*.png public/*.svg ./public/
RUN npm run build

# 3. Builder stage for Composer dependencies
FROM --platform=$BUILDPLATFORM composer:2@sha256:e9b7acaf51666397cca0df2e570b7e1bf01a3bb8154737244025b6e215baaa0e AS composer-builder
WORKDIR /app
COPY composer.* ./
RUN composer install --no-dev --no-autoloader --no-scripts --ignore-platform-reqs

# Finalize autoloader in builder to keep final image clean
COPY . .
RUN composer dump-autoload --classmap-authoritative --no-dev --no-scripts

# 4. Final production image
FROM base AS final
WORKDIR /app

# Production PHP config with OPcache + JIT
COPY docker/php-prod.ini /usr/local/etc/php/conf.d/99-prod.ini

ENV SERVER_NAME=:80
ENV APP_ENV=production
ENV APP_DEBUG=false

# Copy application files
COPY . .

# Copy PHP dependencies (including pre-generated autoloader)
COPY --from=composer-builder /app/vendor ./vendor

# Copy built frontend assets
COPY --from=frontend-builder /app/public/build ./public/build
COPY --from=frontend-builder /app/public/sw.js ./public/sw.js

# Finalize Laravel
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

RUN mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs \
    && mkdir -p /data/caddy /config/caddy \
    && touch storage/logs/laravel.log

# Ce qui ne dépend pas de l'environnement se calcule ici, une fois par image,
# pas à chaque démarrage de chaque conteneur.
RUN php artisan package:discover --ansi \
    && php artisan storage:link \
    && php artisan filament:assets \
    && php artisan log-viewer:publish --no-interaction \
    && php artisan view:cache \
    && php artisan event:cache

# Le cache fichier d'OPcache en ligne de commande (docker/php-cli/zz-cli.ini,
# que worker et scheduler chargent) : OPcache n'écrit que dans un dossier qui
# existe déjà, et refuse de démarrer sans lui (#1968).
RUN mkdir -p /tmp/opcache \
    && chown -R www-data:www-data storage bootstrap/cache public /data /config /tmp/opcache \
    && chmod -R 775 storage bootstrap/cache public /data /config

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:80/up || exit 1

# Expose production port
EXPOSE 80

# La version et la révision de l'image, que la CI passe au build : chaque
# conteneur les annonce à son démarrage, et la page « Santé » compare app,
# worker et scheduler (#1813). Après le dernier RUN : un RUN placé après un
# ARG reçoit sa valeur, et un commit neuf le relancerait à chaque construction.
ARG APP_VERSION=dev
ARG APP_REVISION=inconnue
ENV APP_VERSION=${APP_VERSION}
ENV APP_REVISION=${APP_REVISION}

USER www-data

ENTRYPOINT ["entrypoint.sh"]
CMD ["php", "artisan", "octane:frankenphp", "--host=0.0.0.0", "--port=80", "--workers=4", "--caddyfile=/app/docker/octane/Caddyfile"]
