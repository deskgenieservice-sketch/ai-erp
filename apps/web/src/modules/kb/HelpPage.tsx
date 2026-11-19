// 帮助中心:系统使用说明目录 + 正文 + AI 问答(只在使用说明范围内检索)
import { RobotOutlined } from '@ant-design/icons';
import { App, Card, Col, Empty, Input, Row, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, ApiError } from '../../api/client';
import { Markdown } from '../../components/Markdown';
import { useApi } from '../../utils/useApi';
import { AnswerView, KbSource } from './KbPage';

interface HelpDoc { id: string; title: string; sort: number; content?: string }

export default function HelpPage() {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ answer: string | null; sources: KbSource[] } | null>(null);
  const docId = params.get('doc');

  const toc = useApi(() => api<HelpDoc[]>('/help/docs', { query: { lang: i18n.language } }), [i18n.language]);
  const doc = useApi(() => (docId ? api<HelpDoc>(`/help/docs/${docId}`) : Promise.resolve(null)), [docId]);

  // 切换语言或首次进入时打开第一篇
  useEffect(() => {
    if (toc.data?.length && (!docId || !toc.data.some((d) => d.id === docId))) setParams({ doc: toc.data[0].id }, { replace: true });
  }, [toc.data, docId, setParams]);

  const ask = async () => {
    if (!question.trim()) return;
    setAsking(true);
    try {
      setResult(await api('/help/ask', { body: { question } }));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setAsking(false);
    }
  };

  return (
    <div>
      <Card size="small" className="mb-3">
        <Input.Search
          size="large" enterButton={<span><RobotOutlined /> {t('kb.ask')}</span>} loading={asking} value={question}
          onChange={(e) => setQuestion(e.target.value)} onSearch={ask} placeholder={t('kb.helpAskPh')} maxLength={1000}
        />
        {asking && <div className="mt-3"><Spin /></div>}
        {result && !asking && <div className="mt-3"><AnswerView {...result} onOpen={(s) => setParams({ doc: s.docId })} /></div>}
      </Card>
      <Row gutter={12}>
        <Col xs={24} lg={6}>
          <Card size="small" title={t('kb.toc')} styles={{ body: { padding: 8 } }}>
            {toc.loading ? <Spin /> : toc.data?.map((d) => (
              <div
                key={d.id} className="erp-app-tile px-3 py-2 cursor-pointer"
                style={{ background: d.id === docId ? 'var(--erp-section-bg)' : undefined, borderLeft: `3px solid ${d.id === docId ? 'var(--erp-primary)' : 'transparent'}` }}
                onClick={() => setParams({ doc: d.id })}
              >
                {d.sort}. {d.title}
              </div>
            ))}
          </Card>
        </Col>
        <Col xs={24} lg={18}>
          <Card size="small">
            {doc.loading ? <Spin /> : doc.data ? <Markdown>{doc.data.content ?? ''}</Markdown> : <Empty />}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
