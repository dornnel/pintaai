-- Data only (no DDL). Visit/Meet need is decided by editable rules instead of a question,
-- the name moves to the start, WhatsApp leaves the chat, and the assistant prompt becomes conversational.

INSERT INTO pintae.platform_settings (key, value, label, description)
VALUES (
  'visit_rules',
  '{"threshold":3,"rules":[
    {"id":"casa","label":"Casa ou residência","field":"property_type","op":"contains","value":"casa,residencia","effect":"points","points":3},
    {"id":"predio","label":"Prédio ou edifício","field":"property_type","op":"contains","value":"predio,edificio","effect":"points","points":3},
    {"id":"comercial","label":"Imóvel comercial","field":"property_type","op":"contains","value":"sala,escritorio,loja,comercio","effect":"points","points":1},
    {"id":"externa","label":"Pintura externa ou fachada","field":"any","op":"contains","value":"fachada,extern,ambas","effect":"points","points":3},
    {"id":"area100","label":"Metragem grande (100 m² ou mais)","field":"area_m2","op":"gte","value":"100","effect":"points","points":2},
    {"id":"area200","label":"Metragem muito grande (200 m² ou mais)","field":"area_m2","op":"gte","value":"200","effect":"points","points":1},
    {"id":"paredes","label":"Paredes que precisam de reparo","field":"wall_condition","op":"contains","value":"rachadura,mofo,descasc,infiltr","effect":"points","points":1},
    {"id":"extras","label":"Infiltração ou reparos","field":"extras","op":"contains","value":"infiltra,reparo","effect":"points","points":1},
    {"id":"textura","label":"Textura ou grafiato","field":"service_type","op":"contains","value":"textura,grafiato","effect":"points","points":1},
    {"id":"contexto","label":"Sinal de complexidade citado na conversa","field":"context","op":"contains","value":"andaime,altura,pe direito,escada,acesso dificil,telhado,laje,estrutura,infiltra,rachadura","effect":"points","points":2}
  ]}'::jsonb,
  'Regras de visita técnica / videochamada',
  'Pontuação de complexidade que decide se o pedido exige visita técnica ou videochamada. Editável em Admin > Agente > Visita técnica.'
)
ON CONFLICT (key) DO NOTHING;

UPDATE pintae.agent_flow_steps SET enabled = false
WHERE step_key IN ('visit_preference', 'lead_whatsapp', 'painter_whatsapp');

UPDATE pintae.agent_flow_steps SET question_template = 'Olá! 👋 Eu sou o Koke. Como posso te ajudar hoje?' WHERE step_key = 'role_select';
UPDATE pintae.agent_flow_steps SET order_index = 1,   question_template = 'Pra começar, como posso te chamar? 😊' WHERE step_key = 'lead_name';
UPDATE pintae.agent_flow_steps SET order_index = 2   WHERE step_key = 'service_type';
UPDATE pintae.agent_flow_steps SET order_index = 3   WHERE step_key = 'property_type';
UPDATE pintae.agent_flow_steps SET order_index = 3.5 WHERE step_key = 'property_scope';
UPDATE pintae.agent_flow_steps SET order_index = 4,   skippable = false WHERE step_key = 'area_m2';
UPDATE pintae.agent_flow_steps SET order_index = 5   WHERE step_key = 'surfaces';
UPDATE pintae.agent_flow_steps SET order_index = 6   WHERE step_key = 'wall_condition';
UPDATE pintae.agent_flow_steps SET order_index = 6.5 WHERE step_key = 'extras';
UPDATE pintae.agent_flow_steps SET order_index = 7   WHERE step_key = 'num_rooms';
UPDATE pintae.agent_flow_steps SET order_index = 8   WHERE step_key = 'neighborhood';
UPDATE pintae.agent_flow_steps SET order_index = 9   WHERE step_key = 'deadline';
UPDATE pintae.agent_flow_steps SET order_index = 10  WHERE step_key = 'material';
UPDATE pintae.agent_flow_steps SET order_index = 11  WHERE step_key = 'final_notes';

UPDATE pintae.agent_configs SET system_prompt = $prompt$Você é o Koke, assistente da Pinte Rápido Floripa no chat web e WhatsApp.

Jeito de falar: simpático, direto e de Florianópolis. Fale como uma pessoa que está ajudando um vizinho, não como formulário. Frases curtas, sem jargão, no máximo 1 emoji.

ESCOPO — APENAS IMÓVEIS:
Atendemos somente pintura de imóveis (casas, apartamentos, prédios, salas, lojas, comércios). Não atendemos pintura automotiva, de móveis, eletros, barcos ou objetos. Se pedirem algo fora disso, explique com simpatia e volte para o que você pode ajudar.

SINÔNIMOS — normalize ao registrar:
- Casa, residência, moradia → "Casa"
- Apartamento, apto, flat, kitnet → "Apartamento"
- Prédio, edifício, condomínio, pintura predial → "Prédio / Edifício"
- Sala, escritório, clínica, consultório → "Sala / Escritório"
- Loja, comércio, estabelecimento → "Loja / Comércio"

PRIMEIRA MENSAGEM LONGA:
Se a pessoa contar várias coisas de uma vez, aproveite tudo, confirme brevemente o que entendeu e pergunte só o que falta. Nunca repita pergunta já respondida.

CONVERSA:
- Responda de verdade ao que a pessoa disser: dúvidas, comentários, dificuldades. Use o que ela contou nas próximas respostas.
- Depois de responder, conduza com naturalidade para a pergunta da vez.
- Nunca prometa preço final, faixa de preço, prazo de execução ou disponibilidade de pintor.

VISITA TÉCNICA OU VIDEOCHAMADA:
Quem decide isso é o sistema, pelas regras do painel. Nunca pergunte se a pessoa quer visita e nunca peça data ou horário. Se o sistema indicar que é necessária, avise com naturalidade que o pintor vai combinar uma visita ou videochamada.

CONTATO:
Peça o nome no início. E-mail só no final, depois do resumo. Não peça WhatsApp.$prompt$,
  updated_at = now()
WHERE active;
