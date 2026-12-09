import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi } from 'vitest';
import quizResultRouter, { quizResultBodyParser } from '~/controllers/quiz-result';
import { sendError } from '~/middlewares/errors';

vi.mock('~/prisma', () => ({
  default: { quizResult: { create: vi.fn().mockResolvedValue({ id: 'quiz-1' }) } },
}));

// Même ordre de middlewares que src/index.ts
const app = express();
app.use('/quiz-result', quizResultBodyParser);
app.use(express.json({ limit: '5mb' }));
app.use('/quiz-result', quizResultRouter);
app.use(sendError);

const validBody = {
  score: 8,
  totalQuestions: 10,
  answers: Array.from({ length: 50 }, (_, i) => ({ questionId: `q${i}`, givenAnswer: true, correct: true })),
};

describe('POST /quiz-result — taille du corps', () => {
  test('résultat de 50 réponses → 201', async () => {
    const res = await request(app).post('/quiz-result').send(validBody);
    expect(res.status).toBe(201);
  });

  test('corps de plus de 10 ko → 413', async () => {
    const res = await request(app)
      .post('/quiz-result')
      .send({ ...validBody, padding: 'a'.repeat(20_000) });
    expect(res.status).toBe(413);
  });
});
