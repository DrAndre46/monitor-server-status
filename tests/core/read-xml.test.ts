// Lettore XML minimo (D-51, spostato in `core/xml` da T-26). Il feed e il salvataggio ne provano già i casi reali;
// qui solo ciò che il lettore garantisce da solo: forma dell'albero, BOM, entità ed errore neutro.
import { describe, expect, it } from 'vitest';
import { XmlSyntaxError, decodeEntities, readXml } from '../../core/xml/read-xml';
import { itemAt } from '../support/item-at';

describe('readXml', () => {
  it('legge elementi, attributi e testo, e ignora il BOM iniziale', () => {
    const root = readXml('﻿<?xml version="1.0"?>\r\n<a x="1"><b>testo &amp; altro</b><c/></a>');
    expect(root.name).toBe('a');
    expect(root.attributes.get('x')).toBe('1');
    expect(root.children.map((child) => child.name)).toEqual(['b', 'c']);
    expect(itemAt(root.children, 0).text).toBe('testo & altro');
  });

  it('lancia un errore neutro, con la riga e senza testo del documento', () => {
    try {
      readXml('<a>\n<b nome-segreto="x">\n</a>');
      expect.unreachable('il lettore doveva lanciare');
    } catch (error) {
      expect(error).toBeInstanceOf(XmlSyntaxError);
      const { detail, message } = error as XmlSyntaxError;
      expect(detail).toMatch(/\(riga 3\)$/);
      expect(message).not.toContain('nome-segreto');
    }
  });
});

describe('decodeEntities', () => {
  it('decodifica le entità nominate e numeriche', () => {
    expect(decodeEntities('a &amp; b &#93; &#x5D;')).toEqual({ text: 'a & b ] ]', valid: true });
  });

  it('segnala un & che non apre un’entità', () => {
    expect(decodeEntities('a & b').valid).toBe(false);
  });
});
