import { defineConfig } from "vitest/config";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    // A suíte cria um PGlite por arquivo de integração e roda as 31 migrations
    // dentro do `beforeEach`. Localmente esse preparo leva ~5-8 s; com 259
    // arquivos em paralelo numa máquina de CI mais lenta ele passa dos 10 s
    // padrão do Vitest e o hook estoura por TEMPO, não por defeito — foi o que
    // derrubou `server/readiness-versao-aprovada.test.ts` numa execução
    // completa que passava isolada. O limite maior não afrouxa asserção
    // nenhuma: um travamento real continua falhando, só que em 30 s.
    hookTimeout: 30000,
    testTimeout: 30000,
    // `drizzle/**` entra pelo contrato do schema: o teste mora ao lado do
    // arquivo que ele trava, e sem esta linha ele simplesmente nao roda — o que
    // e pior do que nao existir, porque parece coberto.
    include: [
      "server/**/*.test.ts",
      "server/**/*.spec.ts",
      "shared/**/*.test.ts",
      "shared/**/*.spec.ts",
      "drizzle/**/*.test.ts",
      // `client/**` entrou porque a tela de "Carregando as obras…" que não
      // terminava morava no front e nenhuma suite o alcançava. Um include sem
      // o cliente é um teste escrito e nunca rodado: verde no CI, defeito no
      // ar. O filtro abaixo limita ao que roda sem DOM.
      "client/**/*.test.ts",
    ],
    // Os testes do cliente sao estaticos por decisao (leem o fonte, nao
    // montam). Montar exigiria jsdom, servidor de tRPC e cookies para provar
    // uma linha de verdade. Os que precisarem de DOM vao para o proprio
    // arquivo, e nao para o include.
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
    ],
  },
});
