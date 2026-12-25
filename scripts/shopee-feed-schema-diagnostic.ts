import { ShopeeClient } from '../src/shopee.js';

const appId = process.env.SHOPEE_APP_ID;
const secret = process.env.SHOPEE_SECRET;

if (!appId || !secret) {
  console.error(JSON.stringify({
    ok: false,
    error: 'Credenciais da Shopee ausentes no ambiente do GitHub Actions.',
    appIdConfigured: Boolean(appId),
    secretConfigured: Boolean(secret),
  }, null, 2));
  process.exit(2);
}

// Diagnóstico deliberadamente limitado à introspecção do schema GraphQL.
const client = new ShopeeClient(appId, secret);

type TypeRef = {
  kind?: string;
  name?: string | null;
  ofType?: TypeRef | null;
};

type SchemaField = {
  name: string;
  description?: string | null;
  args?: { name: string; description?: string | null; type: TypeRef; defaultValue?: string | null }[];
  type: TypeRef;
};

function typeName(type: TypeRef | null | undefined): string {
  if (!type) return 'unknown';
  if (type.name) return type.name;
  return type.kind === 'NON_NULL'
    ? `${typeName(type.ofType)}!`
    : type.kind === 'LIST'
      ? `[${typeName(type.ofType)}]`
      : type.kind ?? 'unknown';
}

try {
  const query = `{
    __schema {
      queryType {
        name
        fields {
          name
          description
          args {
            name
            description
            defaultValue
            type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
          }
          type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
        }
      }
      types {
        kind
        name
        description
        fields { name description args { name type { kind name ofType { kind name ofType { kind name } } } } type { kind name ofType { kind name ofType { kind name } } } }
        inputFields { name description type { kind name ofType { kind name ofType { kind name } } } }
        enumValues { name description }
      }
    }
  }`;

  const data = await client.gql<{
    __schema: {
      queryType: { name: string; fields: SchemaField[] };
      types: { kind: string; name: string | null; description?: string | null }[];
    };
  }>(query);

  const rootFields = data.__schema.queryType.fields;
  const relevantFields = rootFields.filter((field) => /feed|item|product/i.test(field.name));
  const feedTypes = data.__schema.types.filter((type) =>
    type.name && /feed|item/i.test(type.name)
  );

  const summarize = (field: SchemaField) => ({
    name: field.name,
    description: field.description ?? null,
    arguments: (field.args ?? []).map((arg) => ({
      name: arg.name,
      type: typeName(arg.type),
      description: arg.description ?? null,
      defaultValue: arg.defaultValue ?? null,
    })),
    returns: typeName(field.type),
  });

  const targets = ['listItemFeeds', 'getItemFeedData'];
  const targetResults = targets.map((name) => {
    const field = rootFields.find((candidate) => candidate.name === name);
    return field ? { exists: true, ...summarize(field) } : { name, exists: false };
  });

  console.log(JSON.stringify({
    ok: true,
    endpoint: 'https://open-api.affiliate.shopee.com.br/graphql',
    schemaIntrospection: 'available',
    queryRoot: data.__schema.queryType.name,
    targetQueries: targetResults,
    relatedRootQueries: relevantFields.map(summarize),
    relatedSchemaTypes: feedTypes,
    totalRootQueries: rootFields.length,
    note: 'Somente introspecção GraphQL read-only. Nenhum feed foi solicitado ou baixado; nenhuma publicação, geração de link, alteração de produção ou deploy foi executado.',
  }, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : 'Erro desconhecido';
  console.error(JSON.stringify({
    ok: false,
    error: message,
    note: 'Somente introspecção GraphQL read-only; nenhuma publicação ou deploy foi executado.',
  }, null, 2));
  process.exit(1);
}
